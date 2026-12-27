import express from "express";
import { rateLimit } from "express-rate-limit";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { database, seed } from "./database.ts";
import { Commerce } from "./commerce.ts";
import { handleMcp } from "./mcp.ts";
import { Agent } from "../packages/agent.ts";
import {
  DomainError,
  publicError,
  requireThat,
  id,
} from "../packages/contracts.ts";
export function createApp(domain: Commerce, origin: string) {
  const app = express();
  app.disable("x-powered-by");
  const agent = new Agent(
    domain,
    process.env.MCP_INTERNAL_URL ?? `${origin}/mcp`,
    process.env.VERCEL === "1" ? "in-process" : "http",
  );
  app.use((req, res, next) => {
    const requestId = randomUUID();
    res.setHeader("X-Request-ID", requestId);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
    );
    res.on("finish", () =>
      console.log(
        JSON.stringify({
          request_id: requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
        }),
      ),
    );
    if (req.headers.origin && req.headers.origin !== origin)
      return res.status(403).json({
        error: { code: "ORIGIN_DENIED", message: "Origin is not allowed." },
      });
    next();
  });
  app.use(express.json({ limit: "64kb" }));
  app.get("/health", (_req, res) => {
    domain.one("SELECT 1");
    res.json({
      status: "ok",
      dataset: domain.one("SELECT count(*) AS restaurants FROM restaurants"),
      model_configured: !!process.env.MODEL_API_KEY,
      revision: process.env.VERCEL_GIT_COMMIT_SHA ?? "local",
      clock: {
        mode: process.env.FIXED_NOW ? "fixed-demo" : "live",
        now: domain.clock().toISOString(),
        time_zone: "Asia/Kolkata",
      },
    });
  });
  const limiter = rateLimit({
    windowMs: 60000,
    limit: 100,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  app.post("/api/eval/token", limiter, (req, res) => {
    requireThat(
      process.env.ENABLE_EVAL === "true",
      "DISABLED",
      "Evaluation tokens are disabled.",
      404,
    );
    res.status(201).json(domain.createUser(req.body));
  });
  app.post("/api/auth/signup", limiter, (req, res) =>
    res.status(201).json(domain.signup(req.body)),
  );
  app.post("/api/auth/login", limiter, (req, res) =>
    res.json(domain.login(req.body)),
  );
  app.use(["/api", "/mcp"], (req, res, next) => {
    try {
      const auth = req.headers.authorization;
      requireThat(
        auth?.startsWith("Bearer "),
        "UNAUTHORIZED",
        "Bearer token required.",
        401,
      );
      res.locals.token = auth!.slice(7);
      res.locals.uid = domain.authenticate(res.locals.token);
      next();
    } catch (e) {
      next(e);
    }
  });
  app.all("/mcp", async (req, res, next) => {
    try {
      await handleMcp(domain, res.locals.uid, req, res);
    } catch (e) {
      next(e);
    }
  });
  app.get("/api/profile", (_req, res) =>
    res.json(domain.profile(res.locals.uid)),
  );
  app.patch("/api/profile", (req, res) =>
    res.json(domain.updateProfile(res.locals.uid, req.body)),
  );
  app.get("/api/restaurants", (req, res) => {
    const query: Record<string, unknown> = { ...req.query };
    for (const key of [
      "budget",
      "min_rating",
      "max_eta",
      "max_spice",
      "min_spice",
      "limit",
    ]) {
      if (query[key] !== undefined) {
        requireThat(
          typeof query[key] === "string",
          "INVALID_INPUT",
          `Query ${key} must be a single number.`,
          400,
        );
        query[key] = Number(query[key]);
      }
    }
    if (query.open_now !== undefined) {
      requireThat(
        query.open_now === "true" || query.open_now === "false",
        "INVALID_INPUT",
        "open_now must be true or false.",
        400,
      );
      query.open_now = query.open_now === "true";
    }
    if (typeof query.allergens === "string")
      query.allergens = query.allergens
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    res.json(domain.search(res.locals.uid, query));
  });
  app.get("/api/restaurants/:restaurantId/menu", (req, res) =>
    res.json(domain.menu(res.locals.uid, String(req.params.restaurantId))),
  );
  app.get("/api/cart", (_req, res) => res.json(domain.cart(res.locals.uid)));
  app.post("/api/cart/items", (req, res) =>
    res.json(domain.call(res.locals.uid, "add_to_cart", req.body)),
  );
  app.patch("/api/cart/items/:dishId", (req, res) => {
    const a = z
      .object({
        quantity: z.number().int().min(0).max(100),
        version: z.number().int().nonnegative(),
      })
      .strict()
      .parse(req.body);
    res.json(
      domain.edit(
        res.locals.uid,
        String(req.params.dishId),
        a.quantity,
        "set",
        a.version,
      ),
    );
  });
  app.delete("/api/cart", (_req, res) =>
    res.json(domain.clear(res.locals.uid)),
  );
  app.post("/api/orders/preview", (_req, res) =>
    res.json(domain.preview(res.locals.uid)),
  );
  app.post("/api/orders", (req, res) =>
    res.status(201).json(domain.call(res.locals.uid, "place_order", req.body)),
  );
  app.get("/api/orders/:orderId", (req, res) =>
    res.json(domain.track(res.locals.uid, String(req.params.orderId))),
  );
  app.post("/api/orders/:orderId/cancel", (req, res) =>
    res.json(
      domain.call(res.locals.uid, "cancel_order", {
        order_id: req.params.orderId,
        ...req.body,
      }),
    ),
  );
  app.post("/api/confirm/high-value", (req, res) => {
    const a = z
      .object({
        confirmation_id: id,
        approval: z.literal("I approve this total above ₹2,000"),
      })
      .strict()
      .parse(req.body);
    res.json(
      domain.approveHighValue(res.locals.uid, a.confirmation_id, a.approval),
    );
  });
  app.post(
    "/api/chat",
    rateLimit({ windowMs: 60000, limit: 30 }),
    async (req, res, next) => {
      const parsed = z
        .object({
          session_id: z.uuid(),
          text: z.string().trim().min(1).max(4000),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) return next(parsed.error);
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      const emit = (v: unknown) => {
        if (!res.writableEnded && !res.destroyed)
          res.write(`data: ${JSON.stringify(v)}\n\n`);
      };
      const disconnected = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) disconnected.abort();
      });
      const heartbeat = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(": keep-alive\n\n");
      }, 15000);
      heartbeat.unref();
      try {
        await agent.turn(
          res.locals.uid,
          res.locals.token,
          parsed.data.session_id,
          parsed.data.text,
          emit,
          disconnected.signal,
        );
      } catch (e) {
        const error = publicError(e);
        console.error(
          JSON.stringify({
            event: "agent_error",
            request_id: res.getHeader("X-Request-ID"),
            code: error.code,
            error_type: e instanceof Error ? e.name : "unknown",
          }),
        );
        emit({ type: "error", error });
      } finally {
        clearInterval(heartbeat);
        if (!res.writableEnded && !res.destroyed) res.end();
      }
    },
  );
  app.get("/api/orders/:orderId/events", (req, res) => {
    const uid = res.locals.uid,
      order = String(req.params.orderId);
    domain.track(uid, order);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    const send = () =>
      res.write(`data: ${JSON.stringify(domain.track(uid, order))}\n\n`);
    send();
    const timer = setInterval(send, 2000);
    // End before serverless request limits; SSE clients can reconnect for a fresh snapshot.
    const deadline = setTimeout(() => res.end(), 55000);
    res.on("close", () => {
      clearInterval(timer);
      clearTimeout(deadline);
    });
  });
  app.use(
    express.static(fileURLToPath(new URL("../apps/web/", import.meta.url))),
  );
  app.use(
    (
      e: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (!res.headersSent)
        res
          .status(
            e instanceof DomainError
              ? e.status
              : e instanceof z.ZodError ||
                  (e as any)?.type === "entity.parse.failed"
                ? 400
                : 500,
          )
          .json({ error: publicError(e) });
    },
  );
  return app;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const db = database();
  seed(db);
  const domain = new Commerce(db);
  const port = Number(process.env.PORT ?? 3000),
    origin = process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`;
  const app = createApp(domain, origin);
  const server = app.listen(port, "0.0.0.0", () =>
    console.log(`Twiggy Genie: ${origin}`),
  );
  const interval = setInterval(
    () => domain.advance(),
    Number(process.env.SIMULATOR_INTERVAL_MS ?? 15000),
  );
  const close = () => {
    clearInterval(interval);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
}
