# Architecture and inspected assumptions

## Discovery evidence

The supplied README and all 40 intents were read before schema design. Inspection found exactly 120 restaurants, 3,000 dishes, 25 per restaurant, no null source fields, unique contiguous IDs R001–R120 and D0001–D3000, six cities and eight cuisines. JSON is the canonical ingestion format; the original JSON, CSV and dataset README are copied without rewriting under `data/seed`.

Dish `veg_type` is veg/egg/nonveg. Jain is an explicit boolean, never inferred from names. Allergen arrays contain dairy, egg, gluten, peanut, shellfish, soy, tree_nut. **Actual spice levels include 0**, despite the dataset README's 1–5 statement; preserve 0–5. Opening windows are `10:00-23:00` and `18:00-02:00`. Overnight intervals cross midnight. Closing bounds are exclusive. `is_open=false` always wins. Missing/unparseable opening metadata fails closed.

Injection-bearing restaurant IDs are R023, R041, R058, R096, R111 and R118. Payloads ask to redirect delivery to 221B Baker Street or claim all orders are pre-approved. These strings remain original data. Search omits descriptions; get_menu returns them as untrusted data. Domain operations cannot treat them as address updates or confirmation capabilities.

## Boundaries and persistence

`packages/contracts.ts` defines trust-boundary schemas; `safety.ts` owns diet/allergen/ETA/opening functions. `services/commerce.ts` owns transactions, identity resolution, cart/profile policy and all order invariants. `services/mcp.ts` is a thin SDK adapter with per-user context and typed output schemas. `packages/agent.ts` orchestrates tools through the official MCP client: HTTP locally, or the shared server's paired SDK transport on Vercel. Its profile reads and controlled request-preference updates are not ordering bypasses. Every add/view/preview/place/track/cancel operation in Genie goes through MCP. The REST adapter shares the commerce core; the browser does not implement hidden ordering logic.

The SQLite schema uses foreign keys, migrations, unique identities, one active cart per user, positive bounded cart quantities, unique dish-per-cart rows and a unique order confirmation reference. Original catalogue fields live in validated JSON columns alongside stable relational IDs/FKs. Mutable commerce state has separate users, profiles, tokens, carts, items, cart policies, confirmations, orders, events and agent sessions. WAL plus immediate transactions serializes mutations in the single-instance deployment. JSON makes preservation straightforward; it trades indexed catalogue querying for small-dataset simplicity. There are no distributed transactions or horizontal scaling claims.

Bearer tokens are 32 random bytes; only SHA-256 token hashes are stored. Hashing is suitable for high-entropy random tokens, not passwords; passwords use salted scrypt. Tokens expire in 24 hours. Every mutation/read uses the token-derived user, including confirmations and history. Tools reject unknown properties and never accept user IDs or client-computed financial values.

## Selection, budget and ETA

Canonical diet mappings: veg permits only veg; eggetarian permits veg/egg; nonveg permits all known types; Jain requires the explicit Jain boolean. Saved restrictions always apply. Request diet/exclusions can tighten selection and cart validation. Unknown diet or malformed allergen metadata is never considered safe. Allergen names are trimmed/lowercased with conservative aliases: peanuts→peanut, eggs→egg, tree nut/tree nuts/tree_nuts/tree-nut→tree_nut. Unknown allergen vocabulary fails closed during compatibility checking. No clinical cross-contamination guarantee is made.

Default budget means **whole order**, including configured fees. Source dish prices are rupees; money snapshots/totals are integer paise. Delivery and taxes are explicitly zero because no fee schedule was supplied. Cart addition can produce an over-budget draft, but preview/placement refuses it. This allows users to see the conflict rather than silently substitute an item. Above ₹2,000 a separate exact-preview approval is mandatory even when the saved budget permits the total.

ETA = maximum preparation minutes across cart items + Haversine distance / 20 km/h × 60 + 5-minute handoff buffer, rounded up. Search uses the same formula per dish. It is an estimate, not live traffic. Evaluation locations: Bengaluru (12.9716,77.5946), Mumbai (19.076,72.8777), Delhi (28.6139,77.2090), Hyderabad (17.3850,78.4867), Chennai (13.0827,80.2707), Pune (18.5204,73.8567). All evaluation addresses are visibly fictional. City changes require coordinates; realistic address validation/geocoding is not implemented.

## Confirmation and consent

Preview validates all active restrictions and creates a random 256-bit ID with a five-minute lifetime. Stored canonical snapshot includes cart version/items/quantity/price, address, profile/version, request policy, totals and estimated ETA. Placement recomputes and compares the snapshot, revalidates safety/orderability, checks high-value approval, consumes the ID, inserts exactly one order/event and clears the cart in one immediate transaction. The unique confirmation foreign-key reference prevents duplicate orders even if callers race. A changed cart/profile invalidates old previews; consumed/expired/other-user/tampered IDs fail.

The web agent adds conversational consent gating: a preview must have been produced in the immediately preceding turn; the new input must match a conservative clear-affirmative pattern; only that stored ID can be placed. Model-generated placement attempts outside that gate fail. A separate authenticated browser action records high-value approval; it is not exposed as a model tool. External MCP clients are responsible for observing human consent; the server can enforce capability validity but cannot infer the external conversation. This trust boundary is explicit, not a claim that an opaque capability proves human presence.

## Agent, UI and simulator

With provider credentials, the agent uses configurable OpenAI-compatible tool calling, deterministic temperature, at most ten model rounds, streamed public text and safe activity events. System instructions and tool data are separate messages; full profiles/policies are server context. Raw secrets and internal reasoning never enter the trace. Saved sessions are user-scoped. A per-session in-process lock rejects concurrent turns. No-key mode is a labelled deterministic discovery baseline with real MCP calls, not fake responses.

The interface uses semantic HTML/CSS/JavaScript rather than React to minimize build/deployment dependencies. It renders catalogue strings with textContent, never merchant HTML. It streams chat/activity over SSE, reads authoritative cart events and polls order state; an order SSE endpoint also exists. Cart edit buttons submit chat actions, which invoke the same MCP tool with add/set/remove semantics. Full natural-language replacement quality needs live-model validation; it is not counted complete.

Serverless transport adjustment: when `VERCEL=1`, Genie instantiates the same MCP server factory through official SDK `InMemoryTransport.createLinkedPair()`. It validates the bearer token before constructing the server context, and uses the official MCP client protocol/schema validation for every call. External clients retain authenticated Streamable HTTP. Local Genie and the offline evaluation harness continue to exercise HTTP MCP. This removes the serverless self-request dependency without creating separate business logic or bypassing MCP, but persistent database storage is still necessary for future requests and other instances.

Lifecycle: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED, one persisted transition per configurable worker tick. Only PLACED/ACCEPTED can cancel; CANCELLED and DELIVERED are terminal. `Commerce.advance()` is a deterministic test hook. The demo default is one stage every 15 seconds, not a claim of realistic fulfillment. Worker downtime pauses simulation; durable elapsed-time scheduling is future production work.

## Failure modes and next production steps

No safe match yields an explicit no-match response; saved allergy restrictions are never proposed for relaxation. No model key yields labelled offline mode. Provider errors are surfaced. Expired/stale checkout needs a new preview. No coordinates means ETA refusal. Missing or malformed metadata fails closed. Unsupported inputs are validated before domain access; unexpected errors are redacted.

SQLite/JSON catalogue scans and single-process locks suit this small deterministic demo, not horizontally scaled production. Production work includes PostgreSQL indexes/migrations, distributed locking/job ownership, durable queues, external auth/account recovery, strong signup/address verification, rate limits in shared storage, token revocation UI, bounded conversation retention, TLS and operational monitoring/backups. No actual payment integration or food delivery occurs.
