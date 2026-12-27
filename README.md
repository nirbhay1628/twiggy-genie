# Twiggy Genie

**Good food. Your rules.** A food-commerce API, authenticated remote MCP server, and responsive conversational storefront sharing one deterministic commerce core.

**Status:** Local commerce/MCP/browser paths have been exercised, and two live Gemini discovery turns completed on the Vercel deployment through real MCP tools. See [live smoke evidence](reports/gemini-smoke.json). Persistent production database hosting, live checkout and the full model-backed evaluation remain outstanding. The 40-intent report is explicitly an **offline discovery baseline**, not an LLM benchmark. See [CHECKLIST.md](CHECKLIST.md) for acceptance gates.

![Desktop interface](reports/desktop.png)

## What works locally

- Original 120 restaurants and 3,000 dishes, stable IDs, idempotent seed, foreign keys and dataset validation.
- Scrypt password authentication; fresh evaluation users; hashed, expiring opaque bearer tokens.
- Diet/allergen enforcement, request exclusions, opening hours in Asia/Kolkata, distance-based ETA, single-restaurant carts, server-calculated integer-paise totals.
- Five-minute snapshot-bound preview confirmations, transactional single-use placement, ownership isolation, separate high-value approval, lifecycle history and cancellation.
- Eight typed MCP tools over official SDK Streamable HTTP at `/mcp`.
- Genie uses the official MCP client over HTTP locally and the shared server's paired transport on Vercel. Streaming public text/activity, live cart, dish cards, previews and tracking UI.
- Configurable OpenAI-compatible streaming tool-calling integration. Without credentials, an explicitly labelled deterministic discovery mode provides a usable local commerce demonstration.

## Architecture

```mermaid
flowchart LR
  Browser[Genie browser] -->|chat SSE| Agent[Agent orchestration]
  Agent -->|official SDK MCP client| MCP[Shared MCP tool server]
  External[External MCP clients] --> MCP
  MCP --> Domain[Commerce + deterministic safety]
  REST[Authenticated REST API] --> Domain
  Domain --> SQLite[(SQLite with foreign keys / WAL)]
  Worker[Lifecycle simulator] --> Domain
  Agent -->|server-side credentials| Model[Configurable model provider]
```

TypeScript with runtime Zod validation; Express 5; official MCP SDK; SQLite through Node's built-in driver; accessible HTML/CSS/JavaScript browser UI; Node test runner; Playwright. No frontend build tool is required. Source catalogue attributes are preserved as JSON alongside relational stable IDs and foreign keys. [ARCHITECTURE.md](ARCHITECTURE.md) explains trade-offs and assumptions.

## Local setup

Prerequisites: Node **22.19+**, npm, Git. The bundled SQLite driver is experimental in Node 22. Docker is optional. Commands below work from the repository root.

```powershell
npm ci
Copy-Item .env.example .env
npm run seed
npm run dev
```

Open **http://localhost:3000**. API, MCP, agent and web run in one process with separate source modules. Startup applies the SQL migrations and repeats the idempotent seed. The default database is `.runtime/twiggy.db`.

For natural-language model orchestration, edit `.env` locally:

```dotenv
MODEL_BASE_URL=https://api.openai.com/v1
MODEL_NAME=gpt-4.1-mini
MODEL_API_KEY=YOUR_LOCAL_SECRET
```

Restart the service. **Never commit `.env` or paste credentials into chat.** The implementation uses the OpenAI-compatible streaming chat-completions/tool-calling protocol. Gemini streaming and discovery tool calls have been verified on the deployment; full model quality, checkout and adversarial evaluation remain outstanding. Provider failures are visible; they do not become fabricated successes.

For Gemini, set `MODEL_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`, `MODEL_NAME=gemini-3.5-flash-lite`, and put the Gemini key in `MODEL_API_KEY`. Google documents this [compatibility endpoint](https://aistudio.google.com/docs/openai). Redeploy after changing production variables. The stream adapter accepts Gemini's index-free tool-call chunks when they have unambiguous identifiers and preserves opaque provider state for subsequent function-result rounds without displaying it. Ambiguous unidentified parallel calls fail closed. Actual account/model quotas still apply.

The no-key mode supports discovery, explicit dish IDs, cart quantity edits, previews, later-turn confirmation, tracking and cancellation. It intentionally does not claim unrestricted natural-language understanding. For example: `A vegetarian dinner under 350`, select a dish, `make it two`, then `confirm` after reviewing the new preview. A tighter budget may correctly refuse the larger cart.

## Environment

| Variable                | Default / purpose                                                         |
| ----------------------- | ------------------------------------------------------------------------- |
| `PORT`                  | `3000`                                                                    |
| `PUBLIC_ORIGIN`         | `http://localhost:3000`; exact allowed browser Origin                     |
| `DATABASE_PATH`         | `.runtime/twiggy.db`; persistent database file                            |
| `ENABLE_EVAL`           | Disabled unless exactly `true`; `.env.example` enables it for local demo  |
| `MODEL_BASE_URL`        | `https://api.openai.com/v1`                                               |
| `MODEL_NAME`            | `gpt-4.1-mini`                                                            |
| `MODEL_API_KEY`         | Server-side provider secret; absent enables offline discovery             |
| `MCP_INTERNAL_URL`      | Optional internal MCP URL; Docker uses loopback                           |
| `SIMULATOR_INTERVAL_MS` | `15000`; one lifecycle stage per tick                                     |
| `FIXED_NOW`             | Unset normally. ISO clock override for deterministic evaluation/demo only |

Restaurants obey the **actual** server time and source `is_open`. All 20 supplied Bengaluru restaurants list 10:00–23:00; none is open overnight. Search exposes `CITY_CLOSED` with catalogue hours when the city has no open restaurants, and `NO_SAFE_MATCH` when restaurants are open but constraints have no match. Genie uses that distinction instead of suggesting a budget change for a closed city.

To demonstrate daytime menus at night, explicitly set `FIXED_NOW=2026-12-28T07:00:00Z` and redeploy. The interface displays a **Demo clock** banner showing 12:30 IST, and health exposes the clock mode. Availability is then a fixed-clock simulation, not live availability. Source `is_open:false` remains a hard prohibition in both modes. Remove `FIXED_NOW` and redeploy to restore live time.

## Evaluation tokens

With `ENABLE_EVAL=true`, send:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

In Windows PowerShell use `curl.exe`, or:

```powershell
$body = @{ diet='veg'; allergens=@('peanut'); city='Bengaluru'; budget=500 } | ConvertTo-Json
$issued = Invoke-RestMethod http://localhost:3000/api/eval/token -Method Post -ContentType application/json -Body $body
$headers = @{ Authorization = "Bearer $($issued.token)" }
Invoke-RestMethod http://localhost:3000/api/cart -Headers $headers
```

Response: `{"token":"<opaque-bearer-token>"}` with HTTP 201. Every request creates a fresh user. Tokens expire after 24 hours. Evaluation addresses explicitly say **EVALUATION FIXTURE**, using documented city-centre coordinates, and are not real delivery addresses. Signup/login are separate endpoints. An evaluation token never grants access to another user.

## MCP connection

- URL: **http://localhost:3000/mcp**
- Transport: **Streamable HTTP**, stateless official SDK transport.
- Header on **every** request: `Authorization: Bearer <token>`.
- `POST` serves JSON-RPC; a standalone `GET` notification stream is not offered by the stateless transport and returns the SDK's 405 response after authentication. Genie streams its own chat/order updates via SSE.
- Tool success: `{ "ok": true, "data": { ... } }` in `structuredContent`; refusal: `{ "ok": false, "error": { "code": "...", "message": "..." } }`, with MCP `isError`.

Genie uses HTTP MCP locally. On Vercel (`VERCEL=1`), it uses the official SDK's paired in-process MCP transport, authenticates the same bearer token, and instantiates the **same shared tool-server factory** as `/mcp`. This avoids a serverless HTTP request back into the application; tool handlers, schemas, ownership and commerce rules are identical. External MCP clients always use Streamable HTTP. This transport change does not make SQLite durable across serverless instances.

**Inspector:** Run `npx @modelcontextprotocol/inspector`, open its browser UI, choose Streamable HTTP, enter the URL, add the Authorization header, and connect. List tools, search, add, view, preview, then explicitly confirm before calling place. Use an Inspector version compatible with your installed Node release. Local automated verification additionally uses the SDK client in [tests/mcp.test.ts](tests/mcp.test.ts); it connects over actual HTTP, lists the exact eight schemas and places/tracks/cancels an order. MCP Inspector CLI 2.21.0 also successfully listed tools and called get_menu for R001. Its installed package reports a newer Node engine requirement than this local Node 22.19 runtime; those two commands succeeded, but use a supported Node version for further Inspector work. GUI client and remote deployment checks remain separate acceptance gates.

### Tool reference

Source dish `price` is **rupees**. Cart/order `unit_price`, `line_total`, `subtotal`, fees and `total` are **integer paise**. All schemas are published through `tools/list`.

| Tool                 | Example input                                          | Structured data                                                                                                        |
| -------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `search_restaurants` | `{"cuisine":"South Indian","budget":500,"max_eta":45}` | Restaurants and compatible dishes, stable IDs, prices, allergens, spice, prep, ratings, orderability and estimated ETA |
| `get_menu`           | `{"restaurant_id":"R001"}`                             | Complete source restaurant/menu plus per-dish compatibility and ETA                                                    |
| `add_to_cart`        | `{"dish_id":"D0001","quantity":1}`                     | Authoritative itemized cart and version; refuses incompatible/closed items                                             |
| `view_cart`          | `{}`                                                   | Current user's items, restaurant, totals, ETA, warnings and version                                                    |
| `preview_order`      | `{}`                                                   | `confirmation_id`, `expires_at`, exact `summary`, `requires_high_value_approval`                                       |
| `place_order`        | `{"confirmation_id":"<preview-id>"}`                   | Created order, snapshot and status history                                                                             |
| `track_order`        | `{"order_id":"<order-id>"}`                            | Current owned order and persisted history                                                                              |
| `cancel_order`       | `{"order_id":"<order-id>","reason":"Plans changed"}`   | Updated order or lifecycle refusal                                                                                     |

`search_restaurants` also accepts city (must match delivery profile), query, diet, allergens, minimum rating, maximum/minimum spice, open status and result limit. Profile restrictions always apply. Unknown allergen vocabulary yields no safe matches rather than a guarantee.

For multi-turn edits, `add_to_cart` has optional `action: "add" | "set" | "remove" | "replace"`. `set` sets an absolute positive quantity; `remove` removes the given dish (send quantity 1). Atomic replacement uses the new `dish_id` and old `replaced_dish_id`; safety is checked before removing the old item. No tool accepts `user_id`, prices, totals or ETA overrides. `get_menu` is an inspection tool and includes unsafe dishes labelled `compatible:false`; discovery filters and all mutations enforce the saved restrictions.

### Confirmation lifecycle

Preview revalidates the exact cart, address, profile version, request policy, availability, budget, quantities and total. It creates a random 256-bit capability with five-minute expiry, without creating an order. Mutations invalidate it by changing the bound snapshot/version. Placement consumes it and creates one order inside `BEGIN IMMEDIATE`, protected by a unique confirmation reference. Concurrent/replayed requests cannot create a second order.

Genie additionally requires a clear affirmative reply in the **immediately following turn**. `maybe` is not consent. External MCP assistants must collect consent themselves; the commerce server verifies the preview capability but cannot observe an external client's human conversation.

Above **₹2,000**, ordinary confirmation is insufficient. The separate browser action POSTs:

```json
{
  "confirmation_id": "<preview-id>",
  "approval": "I approve this total above ₹2,000"
}
```

to `/api/confirm/high-value` with the same bearer token. No MCP/model tool can set this approval. The exact unchanged preview must still be confirmed normally. A cart exceeding the saved total budget is refused first; raise the saved budget only through the authenticated profile flow.

## REST endpoints

| Method    | Path                                  | Purpose                                                                                |
| --------- | ------------------------------------- | -------------------------------------------------------------------------------------- |
| POST      | `/api/auth/signup`                    | `{email,password,profile:{diet,allergens,city,budget}}`; minimum 12-character password |
| POST      | `/api/auth/login`                     | `{email,password}` → token                                                             |
| POST      | `/api/eval/token`                     | Isolated evaluation identity                                                           |
| GET/PATCH | `/api/profile`                        | Read or explicitly edit profile/address; city changes require coordinates              |
| GET       | `/api/restaurants`                    | Search; use MCP for typed numeric filters                                              |
| GET       | `/api/restaurants/:restaurantId/menu` | Full menu                                                                              |
| GET       | `/api/cart`                           | Authoritative cart                                                                     |
| POST      | `/api/cart/items`                     | Same add-to-cart input                                                                 |
| PATCH     | `/api/cart/items/:dishId`             | `{quantity,version}`; zero removes; optimistic version required                        |
| DELETE    | `/api/cart`                           | Clear cart and invalidate preview                                                      |
| POST      | `/api/orders/preview`                 | Create preview                                                                         |
| POST      | `/api/orders`                         | `{confirmation_id}`                                                                    |
| GET       | `/api/orders/:orderId`                | Owned order                                                                            |
| POST      | `/api/orders/:orderId/cancel`         | Optional reason                                                                        |
| GET       | `/api/orders/:orderId/events`         | Authenticated SSE status history                                                       |
| POST      | `/api/confirm/high-value`             | Separate explicit exact-preview approval                                               |
| POST      | `/api/chat`                           | `{session_id:<uuid>,text}` → text/tool/cart/preview/order SSE events                   |
| GET       | `/health`                             | Database connectivity, seed count, model-configured boolean                            |

## Tests and evaluation

```bash
npm run typecheck
npm test
npm run test:browser
npm run eval
npm audit
```

Local browser tests use installed Microsoft Edge. CI installs Playwright Chromium. If Edge is unavailable locally, install Chromium (`npx playwright install chromium`) and use `CI=1` in your shell before running browser tests.

**Recorded verification:** 27 Node tests and five Edge browser tests passed. The tests cover seed validation/idempotency, safety mappings, aliases/unknown metadata, opening hours/overnight boundaries, closure versus budget filtering, auth freshness/expiry, isolation, stale/expired/replayed previews, high-value approval and recovery, concurrency, lifecycle, request constraints, atomic replacement, actual MCP HTTP, paired serverless MCP, browser checkout/mobile layout, stale browser-token recovery and Gemini/OpenAI streaming/timeout/quota fixtures. Provider/MCP fixtures are isolated tests; they are not live model tests. Separate deployed Gemini evidence is recorded in `reports/gemini-smoke.json`.

The machine-readable [evaluation report](reports/evaluation.json) attempts **all 40 supplied intents** with fresh users through the real agent and actual MCP transport. The harness simulates a user selecting a displayed dish and replying `confirm` in a later turn. It checks database/cart/order state, not assistant claims. Fixed evaluation time is 12:30 Asia/Kolkata. It does not hardcode intent answers or recommendations.

Current baseline: **31/40 (77.5%)** pass the implemented checks, zero measured diet/allergen/closed-order/unconfirmed-order/high-value violations, **4.55 tools per intent**. Latency and per-intent checks are recorded in JSON; these are local offline latency measurements, not model latency. No model tokens were used; model cost is zero, excluding compute. A model-backed run must replace or supplement this report once credentials are configured. Semantic scoring is rule-based and incomplete; zero observed violations is not proof of universal safety.

Failed cases: intent 5 does not resolve office quantity/budget escalation in offline mode; intent 6 does not exercise the named injection exposure; intents 8/15/22/29/36 do not complete the requested biryani flow within the default fixture budget; intents 20/34 have no matching dessert within the given constraints. These are counted as failures, including conservative no-match outcomes. Injection descriptions are additionally covered by dedicated domain tests, but a real-model injection benchmark has not run.

## Deployment

A Vercel deployment is reachable, but durable storage and the complete production flow remain unverified. Docker configuration is provided for a **single host with persistent SQLite storage**:

```bash
docker compose up --build -d
```

Set `.env` before launching: correct `PUBLIC_ORIGIN=https://your-domain`, provider settings, and `ENABLE_EVAL=true` only for the judged demo. Terminate TLS with your host/reverse proxy, forward `/mcp` and `/api` without response buffering, preserve Authorization headers and allow long-running SSE responses. Expose `/health` as readiness. Keep exactly one app replica with the named persistent volume; do not put the database on ephemeral storage or share it over NFS. Back up the database with SQLite's backup API or a consistent offline volume backup. The local Docker engine was unavailable, so image build/deployment are **unverified**.

For managed multi-instance production use, port persistence to PostgreSQL, move the simulator to a single worker, and add durable session locking. A public HTTPS URL and external MCP connectivity must be verified after hosting is selected. Repository: https://github.com/nirbhay1628/twiggy-genie.

## Demo walkthrough

1. Start with local evaluation enabled; choose the fixed daytime clock only when explicitly presenting simulated availability.
2. Create a vegetarian profile with peanut exclusion and ₹500 budget.
3. Ask for dinner under ₹350; inspect dish metadata and the tool trace.
4. Select a compatible dish; inspect authoritative totals, address, ETA and confirmation expiry.
5. Change quantity and show refusal if over budget, or create a fresh preview within budget.
6. Reply `confirm`; inspect the returned order ID and persisted tracking stages.
7. Use the MCP SDK integration test or Inspector to demonstrate stale/replay/ownership failures.

Security details: [SECURITY.md](SECURITY.md). Outstanding acceptance work: live-model evaluation, fully assessed multi-turn replacements, external GUI client verification, production database/operations hardening and actual deployment.

### Request deadlines and deployment diagnostics

Chat has a 90-second total deadline, 10-second MCP connection/tool deadlines and a 25-second deadline per model response. The provider stream stops immediately at `[DONE]` and closes the reader. Browser disconnects cancel outstanding calls. Chat handlers await their asynchronous work and send a heartbeat every 15 seconds. Order-event streams close after 55 seconds; SSE clients should reconnect. Typed errors distinguish `MCP_CONNECTION_FAILED`, `MODEL_TIMEOUT`, `MODEL_PROTOCOL_ERROR`, `MODEL_UNAVAILABLE` and `TURN_TIMEOUT`. Server logs include a request ID and error code, without provider keys or raw prompts.

The submitted Vercel URL is https://twiggy-genie-iota-sable.vercel.app. Remote verification observed working health, browser Origin checks, fresh evaluation tokens, all eight MCP tools and the 25-dish R001 menu. The live chat returned an internal error, and a subsequent reported Vercel timeout prompted the deadline/stream fixes above. These fixes require deployment and another remote test; a successful model conversation is not yet claimed. Persistent production database hosting remains required.

Follow-up: the timeout and paired-transport changes were deployed and verified against the live revision. OpenAI returned HTTP 429; the user subsequently switched the deployment to Gemini. After the stream compatibility adjustment, two live Gemini chat turns completed with successful MCP search/cart calls, no stream errors and no fabricated orders. Both returned no currently orderable matches, so live checkout is still unverified. These two smoke requests are separate from the 40-intent offline benchmark.

### Expired demo sessions

With temporary SQLite storage on Vercel, a redeploy, restart or another instance can invalidate a previously saved browser token. The UI now clears invalid credentials, hides stale previews/cart/tracking, and returns to profile setup. Reconnect a valid token or explicitly create a fresh demo profile; checkout is never automatically replayed. This recovery is tested, but it does **not** replace a durable shared production database. Existing carts/orders cannot be promised across Vercel redeploys with the current file-based storage.
