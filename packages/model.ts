import { DomainError, requireThat } from "./contracts.ts";
import type { Activity } from "./agent.ts";
import { randomUUID } from "node:crypto";
/** Read only public model text/tool deltas. Stop at [DONE], even if the provider keeps its connection open. */
export async function modelTurn(
  messages: unknown[],
  tools: unknown[],
  emit: (e: Activity) => void,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
) {
  const signal = AbortSignal.any([
    AbortSignal.timeout(options.timeoutMs ?? 25000),
    ...(options.signal ? [options.signal] : []),
  ]);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(
      `${(process.env.MODEL_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: process.env.MODEL_NAME ?? "gpt-4.1-mini",
          temperature: 0,
          messages,
          tools,
          stream: true,
          stream_options: { include_usage: true },
        }),
        signal,
      },
    );
    if (response.status === 429) {
      const details = (await response.json().catch(() => null)) as {
        error?: { code?: string; type?: string };
      } | null;
      const category = details?.error?.code ?? details?.error?.type;
      if (
        category === "insufficient_quota" ||
        category === "billing_hard_limit_reached"
      )
        throw new DomainError(
          "MODEL_QUOTA_EXCEEDED",
          "The model provider reports exhausted API credits or a billing limit. Check billing for the API key's project.",
          502,
        );
      throw new DomainError(
        "MODEL_RATE_LIMITED",
        "The model provider returned HTTP 429. Wait before retrying and check the API project's rate limits and available credits.",
        502,
      );
    }
    requireThat(
      response.ok && response.body,
      "MODEL_UNAVAILABLE",
      `Model provider returned HTTP ${response.status}.`,
      502,
    );
    requireThat(
      response.headers.get("content-type")?.includes("text/event-stream"),
      "MODEL_PROTOCOL_ERROR",
      "The configured provider did not return a chat-completions event stream. Check MODEL_BASE_URL and MODEL_NAME.",
      502,
    );
    let buffer = "",
      content = "";
    const calls: any[] = [];
    let providerState: unknown;
    const decoder = new TextDecoder();
    reader = response.body.getReader();
    stream: while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let pos;
      while ((pos = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, pos);
        buffer = buffer.slice(pos + 2);
        for (const line of frame.split("\n")) {
          if (!line.startsWith("data: ")) continue;
          const data = line.slice(6);
          if (data === "[DONE]") break stream;
          let json;
          try {
            json = JSON.parse(data);
          } catch {
            throw new DomainError(
              "MODEL_PROTOCOL_ERROR",
              "The provider returned an invalid event stream.",
              502,
            );
          }
          requireThat(
            !json.error,
            "MODEL_PROVIDER_ERROR",
            "The provider reported a streaming error. Check its usage and error logs.",
            502,
          );
          if (json.usage) emit({ type: "usage", data: json.usage });
          const delta = json.choices?.[0]?.delta;
          if (!delta) continue;
          if (delta.extra_content) providerState = delta.extra_content;
          if (delta.content) {
            content += delta.content;
            emit({ type: "text", text: delta.content });
          }
          for (const tc of delta.tool_calls ?? []) {
            let index = tc.index;
            if (index === undefined || index === null) {
              if (tc.id) {
                const existing = calls.findIndex((c) => c?.id === tc.id);
                index = existing >= 0 ? existing : calls.length;
              } else {
                requireThat(
                  delta.tool_calls.length === 1 &&
                    calls.filter(Boolean).length <= 1,
                  "MODEL_PROTOCOL_ERROR",
                  "Provider omitted identifiers for ambiguous parallel tool calls.",
                  502,
                );
                index = calls.length ? calls.findIndex(Boolean) : 0;
              }
            }
            requireThat(
              Number.isInteger(index) && index >= 0 && index < 32,
              "MODEL_PROTOCOL_ERROR",
              "Invalid tool-call stream.",
              502,
            );
            const current = (calls[index] ??= {
              id: "",
              type: "function",
              function: { name: "", arguments: "" },
            });
            if (tc.id) {
              requireThat(
                typeof tc.id === "string" &&
                  (!current.id || current.id === tc.id),
                "MODEL_PROTOCOL_ERROR",
                "Provider changed a tool-call identifier mid-stream.",
                502,
              );
              current.id = tc.id;
            }
            if (tc.function?.name && tc.function.name !== current.function.name)
              current.function.name += tc.function.name;
            if (tc.function?.arguments)
              current.function.arguments += tc.function.arguments;
            // Preserve opaque provider state for subsequent tool-result rounds; never emit it to the UI.
            if (tc.extra_content) current.extra_content = tc.extra_content;
            calls[index] = current;
          }
        }
      }
    }
    requireThat(
      content || calls.length,
      "MODEL_EMPTY_RESPONSE",
      "The provider returned no response text or tool calls.",
      502,
    );
    return {
      role: "assistant",
      content: content || null,
      ...(calls.length
        ? {
            tool_calls: calls
              .filter(Boolean)
              .map((c) => ({ ...c, id: c.id || `call_${randomUUID()}` })),
          }
        : {}),
      ...(providerState ? { extra_content: providerState } : {}),
    };
  } catch (e) {
    if (options.signal?.aborted) throw e;
    if (signal.aborted)
      throw new DomainError(
        "MODEL_TIMEOUT",
        "The model provider did not finish within its time limit. Check provider availability or select a faster model.",
        504,
      );
    if (e instanceof DomainError) throw e;
    throw new DomainError(
      "MODEL_CONNECTION_FAILED",
      "The model provider connection failed. Check MODEL_BASE_URL and provider availability.",
      502,
    );
  } finally {
    await reader?.cancel().catch(() => {});
  }
}
