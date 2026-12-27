import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { database, seed } from "../services/database.ts";
import { Commerce } from "../services/commerce.ts";
import { connectInProcessMcp } from "../services/mcp.ts";
import { Agent } from "../packages/agent.ts";
import { toolInputs } from "../packages/contracts.ts";
test("serverless MCP transport authenticates and uses the same eight tools and commerce rules", async () => {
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
  try {
    await assert.rejects(
      connectInProcessMcp(domain, "invalid"),
      (e: any) => e.code === "UNAUTHORIZED",
    );
    const client = await connectInProcessMcp(domain, token);
    try {
      assert.deepEqual(
        (await client.listTools()).tools.map((t) => t.name).sort(),
        Object.keys(toolInputs).sort(),
      );
      const menu = await client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R001" },
      });
      assert.equal((menu.structuredContent as any).data.dishes.length, 25);
      const invalid = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: "invalid" },
      });
      assert.equal((invalid.structuredContent as any).ok, false);
    } finally {
      await client.close();
    }
    const events: any[] = [];
    const agent = new Agent(
      domain,
      "http://unreachable.invalid/mcp",
      "in-process",
    );
    await agent.turn(uid, token, randomUUID(), "Add D0001", (e) =>
      events.push(e),
    );
    assert.ok(events.some((e) => e.type === "preview"));
    assert.equal(domain.cart(uid).items[0].id, "D0001");
    assert.equal(domain.all("SELECT * FROM orders").length, 0);
  } finally {
    db.close();
  }
});
