import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { modelTurn } from "../packages/model.ts";
async function fixtureServer(handler: Parameters<typeof createServer>[1]) {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address() as { port: number };
  return {
    server,
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
test("Gemini tool chunks without indexes preserve identifiers and opaque provider state", async () => {
  const previous = process.env.MODEL_BASE_URL;
  const signature = { google: { thought_signature: "opaque-test-fixture" } };
  const fixture = await fixtureServer((_req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    for (const delta of [
      {
        tool_calls: [
          {
            id: "gemini_call",
            function: { name: "view_cart", arguments: "{" },
            extra_content: signature,
          },
        ],
      },
      {
        tool_calls: [
          {
            id: "gemini_call",
            function: { name: "view_cart", arguments: "}" },
          },
        ],
      },
    ])
      res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  process.env.MODEL_BASE_URL = fixture.url;
  try {
    const events: any[] = [];
    const result = await modelTurn([], [], (e) => events.push(e));
    assert.equal(result.tool_calls?.[0].id, "gemini_call");
    assert.equal(result.tool_calls?.[0].function.name, "view_cart");
    assert.equal(result.tool_calls?.[0].function.arguments, "{}");
    assert.deepEqual(result.tool_calls?.[0].extra_content, signature);
    assert.ok(!JSON.stringify(events).includes("opaque-test-fixture"));
  } finally {
    if (previous === undefined) delete process.env.MODEL_BASE_URL;
    else process.env.MODEL_BASE_URL = previous;
    await fixture.close();
  }
});
test("unidentified parallel tool calls are rejected rather than merged", async () => {
  const previous = process.env.MODEL_BASE_URL;
  const fixture = await fixtureServer((_req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ function: { name: "view_cart", arguments: "{}" } }, { function: { name: "preview_order", arguments: "{}" } }] } }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  process.env.MODEL_BASE_URL = fixture.url;
  try {
    await assert.rejects(
      modelTurn([], [], () => {}),
      (e: any) => e.code === "MODEL_PROTOCOL_ERROR",
    );
  } finally {
    if (previous === undefined) delete process.env.MODEL_BASE_URL;
    else process.env.MODEL_BASE_URL = previous;
    await fixture.close();
  }
});
test("provider quota and rate-limit errors are actionable without exposing provider messages", async () => {
  const previous = process.env.MODEL_BASE_URL;
  let category = "insufficient_quota";
  const fixture = await fixtureServer((_req, res) => {
    res.statusCode = 429;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        error: { code: category, message: "PRIVATE PROVIDER DETAILS" },
      }),
    );
  });
  process.env.MODEL_BASE_URL = fixture.url;
  try {
    await assert.rejects(
      modelTurn([], [], () => {}),
      (e: any) =>
        e.code === "MODEL_QUOTA_EXCEEDED" && !e.message.includes("PRIVATE"),
    );
    category = "rate_limit_exceeded";
    await assert.rejects(
      modelTurn([], [], () => {}),
      (e: any) =>
        e.code === "MODEL_RATE_LIMITED" && !e.message.includes("PRIVATE"),
    );
  } finally {
    if (previous === undefined) delete process.env.MODEL_BASE_URL;
    else process.env.MODEL_BASE_URL = previous;
    await fixture.close();
  }
});
test(
  "DONE marker completes a response even when provider does not close the stream",
  { timeout: 5000 },
  async () => {
    const previous = process.env.MODEL_BASE_URL;
    const fixture = await fixtureServer((_req, res) => {
      res.setHeader("Content-Type", "text/event-stream");
      res.write(
        'data: {"choices":[{"delta":{"content":"Ready."}}]}\n\ndata: [DONE]\n\n',
      );
    });
    process.env.MODEL_BASE_URL = fixture.url;
    try {
      const result = await modelTurn([], [], () => {}, { timeoutMs: 500 });
      assert.equal(result.content, "Ready.");
    } finally {
      if (previous === undefined) delete process.env.MODEL_BASE_URL;
      else process.env.MODEL_BASE_URL = previous;
      await fixture.close();
    }
  },
);
test(
  "unresponsive provider produces a bounded typed timeout",
  { timeout: 5000 },
  async () => {
    const previous = process.env.MODEL_BASE_URL;
    const fixture = await fixtureServer(() => {});
    process.env.MODEL_BASE_URL = fixture.url;
    try {
      await assert.rejects(
        modelTurn([], [], () => {}, { timeoutMs: 50 }),
        (e: any) => e.code === "MODEL_TIMEOUT",
      );
    } finally {
      if (previous === undefined) delete process.env.MODEL_BASE_URL;
      else process.env.MODEL_BASE_URL = previous;
      await fixture.close();
    }
  },
);
test(
  "wrong provider protocol gives an actionable error",
  { timeout: 5000 },
  async () => {
    const previous = process.env.MODEL_BASE_URL;
    const fixture = await fixtureServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end('{"ok":true}');
    });
    process.env.MODEL_BASE_URL = fixture.url;
    try {
      await assert.rejects(
        modelTurn([], [], () => {}),
        (e: any) => e.code === "MODEL_PROTOCOL_ERROR",
      );
    } finally {
      if (previous === undefined) delete process.env.MODEL_BASE_URL;
      else process.env.MODEL_BASE_URL = previous;
      await fixture.close();
    }
  },
);
test("model SSE adapter assembles fragmented tool arguments and streams public text", async () => {
  const old = process.env.MODEL_BASE_URL;
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    for (const event of [
      { choices: [{ delta: { content: "Checking " } }] },
      {
        choices: [
          {
            delta: {
              content: "options.",
              tool_calls: [
                {
                  index: 0,
                  id: "call_1",
                  function: {
                    name: "search_restaurants",
                    arguments: '{"budget":',
                  },
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { arguments: "300}" } }],
            },
          },
        ],
      },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } },
    ])
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(3203, resolve));
  process.env.MODEL_BASE_URL = "http://localhost:3203";
  try {
    const events: any[] = [];
    const msg = await modelTurn([], [], (e) => events.push(e));
    assert.equal(msg.content, "Checking options.");
    assert.equal(msg.tool_calls?.[0].function.arguments, '{"budget":300}');
    assert.equal(events.filter((e) => e.type === "text").length, 2);
    assert.equal(events.at(-1).data.prompt_tokens, 10);
  } finally {
    if (old === undefined) delete process.env.MODEL_BASE_URL;
    else process.env.MODEL_BASE_URL = old;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
