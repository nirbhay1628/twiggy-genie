import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { database, seed } from "../services/database.ts";
import { Commerce } from "../services/commerce.ts";
import { Agent } from "../packages/agent.ts";
test("Gemini-compatible tool loop preserves provider metadata and emits real search options", async () => {
  const previous = {
    key: process.env.MODEL_API_KEY,
    url: process.env.MODEL_BASE_URL,
  };
  const db = database(":memory:");
  seed(db);
  const domain = new Commerce(db, () => new Date("2026-12-27T07:00Z"));
  const { token } = domain.createUser({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  });
  const uid = domain.authenticate(token);
  let requests = 0;
  let preserved = false;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const data = JSON.parse(body);
      requests++;
      res.setHeader("Content-Type", "text/event-stream");
      if (requests === 1) {
        res.end(
          `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ id: "gemini_search", function: { name: "search_restaurants", arguments: '{"limit":1}' }, extra_content: { google: { thought_signature: "opaque-fixture" } } }] } }] })}\n\ndata: [DONE]\n\n`,
        );
      } else {
        preserved = data.messages.some(
          (m: any) =>
            m.tool_calls?.[0]?.extra_content?.google?.thought_signature ===
            "opaque-fixture",
        );
        const tool = data.messages.find((m: any) => m.role === "tool");
        const results = JSON.parse(tool.content);
        res.end(
          `data: ${JSON.stringify({ choices: [{ delta: { content: results.data.restaurants.length ? "Matching options are shown below." : "No options match." } }] })}\n\ndata: [DONE]\n\n`,
        );
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.MODEL_API_KEY = "isolated-test-key";
  process.env.MODEL_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const agent = new Agent(domain, "http://unused.invalid", "in-process");
    const events: any[] = [];
    await agent.turn(
      uid,
      token,
      randomUUID(),
      "Find vegetarian food under 500",
      (e) => events.push(e),
    );
    assert.equal(requests, 2);
    assert.equal(preserved, true);
    assert.ok(
      events.some(
        (e) => e.type === "options" && e.data.restaurants.length === 1,
      ),
    );
    assert.ok(
      events.some(
        (e) => e.type === "text" && e.text.includes("Matching options"),
      ),
    );
    assert.ok(events.some((e) => e.type === "done" && e.mode === "model"));
    assert.ok(!JSON.stringify(events).includes("opaque-fixture"));
    assert.equal(domain.all("SELECT * FROM orders").length, 0);
  } finally {
    if (previous.key === undefined) delete process.env.MODEL_API_KEY;
    else process.env.MODEL_API_KEY = previous.key;
    if (previous.url === undefined) delete process.env.MODEL_BASE_URL;
    else process.env.MODEL_BASE_URL = previous.url;
    db.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
