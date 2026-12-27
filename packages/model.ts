import { requireThat } from "./contracts.ts";
import type { Activity } from "./agent.ts";
/** OpenAI-compatible SSE reader. Only public text, tool activity and token counts reach the UI. */
export async function modelTurn(
  messages: unknown[],
  tools: unknown[],
  emit: (e: Activity) => void,
) {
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
      signal: AbortSignal.timeout(60000),
    },
  );
  requireThat(
    response.ok && response.body,
    "MODEL_UNAVAILABLE",
    `Model provider returned HTTP ${response.status}.`,
    502,
  );
  let buffer = "",
    content = "";
  const calls: any[] = [];
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  while (true) {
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
        if (data === "[DONE]") continue;
        const json = JSON.parse(data);
        if (json.usage) emit({ type: "usage", data: json.usage });
        const delta = json.choices?.[0]?.delta;
        if (!delta) continue;
        if (delta.content) {
          content += delta.content;
          emit({ type: "text", text: delta.content });
        }
        for (const tc of delta.tool_calls ?? []) {
          requireThat(
            Number.isInteger(tc.index) && tc.index >= 0 && tc.index < 32,
            "MODEL_UNAVAILABLE",
            "Invalid tool-call stream.",
          );
          const current = (calls[tc.index] ??= {
            id: "",
            type: "function",
            function: { name: "", arguments: "" },
          });
          if (tc.id) current.id += tc.id;
          if (tc.function?.name) current.function.name += tc.function.name;
          if (tc.function?.arguments)
            current.function.arguments += tc.function.arguments;
          calls[tc.index] = current;
        }
      }
    }
  }
  return {
    role: "assistant",
    content: content || null,
    ...(calls.length ? { tool_calls: calls.filter(Boolean) } : {}),
  };
}
