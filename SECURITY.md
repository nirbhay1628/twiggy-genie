# Security policy and threat model

Assets: identity tokens, dietary restrictions, addresses, carts, confirmation capabilities and order ownership. Threats include malicious merchant text, adversarial user/model tool arguments, cross-user ID guessing, confirmation replay/races, stale profile/cart state and unsafe unknown metadata.

## Enforced controls

- All MCP and private API requests authenticate opaque expiring bearer tokens; only token hashes are persisted. Passwords use random-salt scrypt and constant-time digest comparison. Never use production credentials in evaluation.
- User identity is derived on the server. Strict tool inputs reject user_id and financial overrides. Reads/mutations are owner-scoped; unknown and other-user orders have the same not-found response.
- Diet, allergens, restaurant city/open state and active request restrictions are enforced in the shared domain. Selection uses exact normalized allergen intersections; unknown/malformed metadata fails closed. Catalogue descriptions cannot update profiles or grant authority.
- Preview IDs are unguessable, expiring, bound to full state and consumed transactionally. A unique order confirmation reference prevents duplicate orders. Profile/cart changes invalidate the prior preview. High-value approval is an additional authenticated exact-preview action unavailable to model tools.
- Genie only places after clear consent to the immediately previous preview. External clients must enforce their own human-consent conversation; MCP itself does not prove human intent.
- The model receives catalogue data only as data. Description injections remain untrusted display text. Search omits descriptions. Browser rendering uses textContent and a restrictive CSP. No internal chain-of-thought or tokens appear in the public tool trace.
- Parameterized SQL, foreign keys, quantity/string bounds, request-size limits, auth/eval/chat rate limits, Origin checks, no CORS wildcard, request IDs and redacted unexpected errors.
- `.env`, databases, node_modules and extracted duplicate source files are ignored by Git. No real model credentials are present in the example configuration.

## Evidence and limits

Automated tests cover diet/allergen violations, all six injected descriptions, immutable addresses under catalogue inspection, identity isolation, closed-state changes, high-value approval, invalid/expired/stale/other-user/replayed previews and concurrent placement. Isolated model-streaming fixtures verify protocol handling; they do not establish a live model's injection resistance. The offline evaluation records zero observed safety violations but deliberately fails the named injection intent because the exposure was not exercised. A model-backed adversarial run remains required.

Single-process rate limits and turn locks are not distributed. Session conversations can contain user information and currently have no retention cleanup. Bearer tokens are held in browser sessionStorage for this demonstration; production should use a reviewed session strategy and robust XSS/account recovery controls. Model providers receive conversation and profile context; assess their data-handling policies before using real addresses or sensitive profiles. The simulator and fixture addresses are not real fulfillment.

Deploy behind HTTPS, use a persistent database volume and private backups, disable the evaluation endpoint outside the judged demo, rotate provider secrets, and never expose the database file. Do not treat this as a production payment system. No payment provider is integrated.

## Reporting

Do not post tokens, addresses, passwords or exploit details in a public issue. Use the repository's private vulnerability reporting channel if the owner enables it; otherwise contact the repository owner privately to arrange disclosure. Include the affected commit, minimal reproduction and expected versus actual behavior without other users' data.
