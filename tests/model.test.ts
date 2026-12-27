import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { modelTurn } from "../packages/model.ts";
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
