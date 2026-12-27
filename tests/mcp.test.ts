import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { database, seed } from "../services/database.ts";
import { Commerce } from "../services/commerce.ts";
import { createApp } from "../services/server.ts";
import { connectMcp } from "../services/mcp.ts";
import { Agent } from "../packages/agent.ts";
test("real HTTP token endpoint, official MCP client, eight tools and concurrent placement", async () => {
  process.env.ENABLE_EVAL = "true";
  const db = database(":memory:");
  seed(db);
  const c = new Commerce(db, () => new Date("2026-12-27T07:00Z"));
  const app = createApp(c, "http://localhost:3199");
  const server = app.listen(3199);
  let client;
  try {
    const issue = async () => {
      const r = await fetch("http://localhost:3199/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet: "veg",
          allergens: ["peanut"],
          city: "Bengaluru",
          budget: 1000,
        }),
      });
      assert.equal(r.status, 201);
      return (await r.json()) as { token: string };
    };
    const a = await issue(),
      b = await issue();
    assert.notEqual(c.authenticate(a.token), c.authenticate(b.token));
    const restSearch = await fetch(
      "http://localhost:3199/api/restaurants?budget=1000&min_rating=3&limit=1&open_now=true",
      { headers: { Authorization: `Bearer ${a.token}` } },
    );
    assert.equal(restSearch.status, 200);
    assert.equal(((await restSearch.json()) as any).restaurants.length, 1);
    assert.equal((await fetch("http://localhost:3199/mcp")).status, 401);
    const bad = await fetch("http://localhost:3199/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "unknown",
        allergens: [],
        city: "Bengaluru",
        budget: -1,
      }),
    });
    assert.equal(bad.status, 400);
    client = await connectMcp("http://localhost:3199/mcp", a.token);
    const listed = await client.listTools();
    assert.deepEqual(
      listed.tools.map((t) => t.name).sort(),
      [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
      ].sort(),
    );
    for (const tool of listed.tools) {
      assert.ok(tool.outputSchema);
      assert.ok(!JSON.stringify(tool.inputSchema).includes("user_id"));
    }
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client!.callTool({ name, arguments: args });
      return r.structuredContent as any;
    };
    assert.equal(
      (await call("get_menu", { restaurant_id: "R001" })).data.dishes.length,
      25,
    );
    assert.equal(
      (await call("place_order", { confirmation_id: "invalid" })).ok,
      false,
    );
    const search = await call("search_restaurants");
    const d = search.data.restaurants[0].dishes[0];
    assert.equal(
      (await call("add_to_cart", { dish_id: d.id, quantity: 1 })).ok,
      true,
    );
    const preview = await call("preview_order");
    const results = await Promise.all([
      call("place_order", { confirmation_id: preview.data.confirmation_id }),
      call("place_order", { confirmation_id: preview.data.confirmation_id }),
    ]);
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(c.all("SELECT * FROM orders").length, 1);
    const order = results.find((r) => r.ok)!.data;
    assert.equal(
      (await call("track_order", { order_id: order.id })).data.status,
      "PLACED",
    );
    assert.equal(
      (await call("cancel_order", { order_id: order.id })).data.status,
      "CANCELLED",
    );
    const agent = new Agent(c, "http://localhost:3199/mcp");
    const sid = randomUUID(),
      events: any[] = [];
    await agent.turn(
      c.authenticate(a.token),
      a.token,
      sid,
      `Add ${d.id}`,
      (e) => events.push(e),
    );
    assert.ok(events.some((e) => e.type === "preview"));
    assert.equal(c.all("SELECT * FROM orders").length, 1);
    await agent.turn(c.authenticate(a.token), a.token, sid, "maybe", () => {});
    assert.equal(c.all("SELECT * FROM orders").length, 1);
  } finally {
    await client?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
