import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { connectMcp } from "../services/mcp.ts";
import { database, seed } from "../services/database.ts";
import { Commerce } from "../services/commerce.ts";
import { Agent } from "../packages/agent.ts";
test(
  "hung MCP initialization times out and aborted turns always release their session lock",
  { timeout: 10000 },
  async () => {
    const server = createServer(() => {});
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}/mcp`;
    const db = database(":memory:");
    seed(db);
    const domain = new Commerce(db);
    const { token } = domain.createUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const uid = domain.authenticate(token);
    try {
      await assert.rejects(connectMcp(url, token, undefined, 50));
      const agent = new Agent(domain, url);
      const sid = randomUUID();
      for (let attempt = 0; attempt < 2; attempt++) {
        await assert.rejects(
          agent.turn(
            uid,
            token,
            sid,
            "something nice",
            () => {},
            AbortSignal.timeout(50),
          ),
          (e: any) => e.code === "TURN_TIMEOUT",
        );
        assert.equal(agent.busy.size, 0);
      }
    } finally {
      db.close();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  },
);
