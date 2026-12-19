# agent-report

`agent-report.js`: every site reports its agent use to MemberSpark's counter, so Admin shows agent stats for all sites (app-kit #243; MemberSpark #5742, #5749). Plain ES module, no dependencies. Lifted from the Meme Desk (`derickca/memes`, `lib/agent-report.js`, memes #50, commits 96b18db, 38535ed, f55f95c); the classifier, route groups and body are the same.

Nothing is stored in the site. The counter classifies the user agent into a family on arrival and keeps daily rollups.

## Setup

1. **Service binding** to the memberspark Worker, in `wrangler.toml` (Pages: Settings, Bindings, or `[[services]]` in `wrangler.toml` for a Worker):

   ```toml
   [[services]]
   binding = "MEMBERSPARK"
   service = "memberspark"
   ```

   A fetch from a site to its own zone's `/c/agent` never reaches the counter (measured, memes #50), so the binding is the transport. Use another binding name with the `binding` option.
2. **Secret** `AGENT_COUNTER_KEY` (the site's agent key; `wrangler secret put AGENT_COUNTER_KEY`, or the Pages secret). Never logged. With no key, nothing is sent and nothing throws.
3. **The owner sets the key's hash** on the site's Numbers page in MemberSpark Admin (MemberSpark #5742). Until then the counter answers 401 and the report is dropped. The counter picks the site from the host of the request, so a request on a host MemberSpark does not know (a preview or `*.pages.dev` address) is answered 404 and dropped; pass the `host` option to name the registered host.

   The Meme Desk's own copy names its binding `AGENT_COUNTER`; when it moves onto this kit, rename the binding to `MEMBERSPARK` or pass `binding: "AGENT_COUNTER"`.

A site on a different zone from memberspark, with no binding, may set `AGENT_COUNTER_URL` (env) or the `url` option to the full `https://.../c/agent` address. With neither a binding nor a URL, nothing is sent.

## Pages Functions: `functions/_middleware.js`

```js
import { pagesMiddleware } from "../agent-report/agent-report.js";

export const onRequest = pagesMiddleware({ routeMap: [["/api/*", "api"], ["/", "page"]] });
```

## Plain Worker

```js
import { withAgentReport } from "./agent-report/agent-report.js";

export default { fetch: withAgentReport(async (request, env, ctx) => new Response("ok")) };
```

## API

- `isAgent(ua)`: true for a named AI agent or a generic fetcher (curl, python-requests, node-fetch ...); false for browsers and an empty user agent.
- `routeGroup(path, map?)`: `page | api | agent-api | docs | other`. `map` is an ordered list of `[pattern, group]`, first match wins, no match is `other`; a pattern is an exact path, `"/x/*"` (that path or anything under it) or a RegExp. The default (`DEFAULT_ROUTE_MAP`) is the Meme Desk's own routes; pass your own.
- `reportBody(request, map?)`: `{ p, u, g }` plus `k` when the request carried a well-formed agent key as its bearer token.
- `reportAgentUse(request, env, waitUntil, options?)`: the check and hand-off; never throws, returns whether a report was queued.
- `report(env, request, options?)`: sends one report, within `timeoutMs` (default 2000), resolving whatever happens.
- `pagesMiddleware(options?)`, `withAgentReport(handler, options?)`: the wrappers. The response is built first and returned untouched; the report goes out after, through `waitUntil`.

Options: `routeMap`, `binding` (default `MEMBERSPARK`), `url`, `host` (the site's host the counter reads; default the request's), `timeoutMs`.

Wire format and auth are the receiving side's (`service/src/counter.js`, `handleCounterAgent`): POST `{ p, u, g, k? }`, `Authorization: Bearer <key>`; 204 stored.

Tests: `test/agent-report.test.mjs`. Not yet proven in a deployed Worker through this kit copy; the Meme Desk's original is proven live.
