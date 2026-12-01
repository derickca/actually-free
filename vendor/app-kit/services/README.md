# app-kit services

Feedback, mail, statistics, problem reports and search indexing for every app, with or without sign-in (spec 01, "services"). Plain Web-standard JavaScript: it runs in a Worker and in Node 22. It imports nothing outside this folder, so an app with no sign-in copies `services/` alone.

## Keys

Each service keeps its own credential. The app passes each one at init, from its own secrets; the kit never stores a key. A service left out of init is not on the returned object.

```js
import { init } from "./services/index.js";

const svc = init({
  product: "example-app",
  mail: { key: env.MAIL_APP_KEY, from: "hello@example.test", senderName: "Example App",
          mailingAddress: "1 Invented Road, Testville", feedbackUrl: "https://example.test/feedback" },
  feedback: { key: env.FEEDBACK_SENDER_KEY },
  stats: { key: env.OPERATOR_DOOR_KEY },
});
```

| Block | Field | Required | What it is |
| --- | --- | --- | --- |
| (top) | `product` | yes | The product's own id. |
| `mail` | `key` | yes | The app's mail-service key, scoped to its from-addresses, kinds and quotas. |
| `mail` | `from` | yes | The default from-address. A call may name another the key allows. |
| `mail` | `senderName` | yes, unless `footer: false` | The sender's name, sent as `from_name` and printed in the footer. With `footer: false` it is optional, and `from_name` goes on the wire only when it is given (#156). |
| `mail` | `mailingAddress` | yes, with `footer: "memberspark"`; otherwise no | The sender's mailing address, printed in the footer. Left out of the unbranded footer, there is no address line: transactional mail needs none. MS-MAIL-1 puts it on every MemberSpark-family email, so `footer: "memberspark"` refuses to start without it. |
| `mail` | `feedbackUrl` | yes, when `footer` is left out | The feedback link printed in the unbranded footer. |
| `mail` | `footer` | no | `"memberspark"` for the MemberSpark family's ruled block, MS-MAIL-1 (#136). `false` for a product that applies its own ruled block (GallerySpark's CASL footer, EX-29): the kit then sends `text` and `html` as given (#56). Left out, the kit appends its unbranded footer, for a product whose family rules no email block. |
| `mail` | `optionalKinds` | no | The kinds registered as optional. Each needs `consent: true` on the call. |
| `mail` | `signInKinds` | no | The kinds `sendSignInLink` may send. Default `["sign-in-link"]`. |
| `mail` | `app` | no | The mail-service app name (`X-Mail-App`). Default: `product`. |
| `mail` | `binding` | no | A service binding to mail-service. With one, the key rides as a bearer token; without, every call is signed over HTTPS. |
| `mail` | `url` | no | mail-service's address. Default `https://mail.certifiable.media`. |
| `mail` | `direct(message)` | no | The app's direct provider, today's break-glass road for sign-in mail. |
| `mail` | `alarm(event)` | no | Called whenever the break-glass road is taken. Wire it to the app's problem log. |
| `feedback` | `key` | no | The app's feedback sender secret, sent as `x-feedback-sender`. Left out, no `x-feedback-sender` goes, and the service still takes the post: on its shared rate bucket, without the per-person cap or the "Service-verified" mark. |
| `feedback` | `binding` | no | A service binding to feedback-service. With one, `submit` goes through `binding.fetch` instead of HTTPS. |
| `feedback` | `service` | no | The feedback service key. Default: `product`. |
| `feedback` | `intakeKey` | no | The app's intake credential, minted by feedback-service for this sender. It is sent as a bearer token on `feedback.intake`, and `intake` refuses to run without it. |
| `feedback` | `url` | no | Default `https://feedback.certifiable.media`. |
| `feedback` | `fields` | no | The product's own form fields and their caps, such as `{ pagelink: 300, right: 2000 }`. `submit` forwards each under `fields` (#57). A declared `name` stands for a person who is not signed in, and the account's name wins. The names `accountId`, `groupId`, `groupName`, `note`, `email` and `type` are refused. |
| `stats` | `key` | one of `key`, `keyHash` | The operator-door credential the centre sends as a bearer token. |
| `stats` | `keyHash` | one of `key`, `keyHash` | The credential's SHA-256 as 64 hex characters, for a door that holds only the hash (`OPERATOR_DOOR_CREDENTIAL_HASH`). `stats.report` needs neither: leave `stats` out and it still builds the answer. |
| `search` | `key`, `host`, `problem`, and `db` or `sent` | yes | See [search](#search). |

## mail

### `mail.send({ to, from?, kind, subject, text, html?, idempotencyKey, replyTo?, consent? })`

Sends through mail-service's `POST /send`. The kit maps the call onto mail-service's fields: `idempotencyKey` becomes `idempotency_key`, `replyTo` becomes `reply_to`, and `senderName` rides as `from_name`.

- `idempotencyKey` is required. A call without one throws, and nothing is sent. A retry with the same key is answered as a duplicate and is never sent twice.
- The kit appends one footer to `text`, and to `html` before `</body>` where there is one. With `footer: "memberspark"` it is MS-MAIL-1 word for word: `<senderName> © <year of the send>`, `By MemberSpark, a BC non-profit`, `<mailingAddress> 🇨🇦`, the flag typed in both parts (MS-MAIL-2). Left out, it is the unbranded block: the sender name, the mailing address when there is one, and the feedback link. With `footer: false` it appends nothing, and the product's own block is the email's one block (EV-MAIL-1); otherwise do not add your own.
- For a kind in `optionalKinds`, the kit refuses to send unless the call passes `consent: true`. Essential kinds need no consent. Suppressions stay mail-service's own.

It answers one of these:

| Answer | When |
| --- | --- |
| `{ ok: true, status: 202, id, state: "queued", duplicate: false }` | Accepted. |
| `{ ok: true, status: 200, id, state, duplicate: true }` | The key was used before; nothing new is sent. |
| `{ ok: false, status: 0, refused: "consent" }` | An optional kind without `consent: true`. Nothing was sent. |
| `{ ok: false, status, error, body }` | mail-service refused, passed straight through (`body` is its whole answer as text, unscrubbed, for the caller to scrub, #156): 400 shape, 401 key, 403 a kind or from-address not on the key, 413 size, 422 suppressed, 429 quota. |
| `{ ok: false, status, error: "unreachable" }` | No answer, or 502/503/504. `send` never falls back. |

### `mail.sendSignInLink({ to, subject, text, html?, idempotencyKey, kind? })`

The same send, for sign-in kinds only (`kind` defaults to `sign-in-link`). When mail-service answers, including a refusal, its answer stands, with `via: "mail-service"`. When it cannot be reached (no answer, or 502/503/504), the kit:

1. calls `alarm({ event: "mail_service_unreachable", product, kind, status, fallback })`, which never names the person;
2. sends through `direct({ to, from, subject, text, html?, kind })`, with the footer, and answers `{ ok: true, via: "direct" }`; or, with no `direct`, answers `{ ok: false, via: "none" }`.

### `mail.check()`

Proves mail-service accepts this app's key, for the smoke (#131). It calls mail-service's `POST /send/check` (derickca/mail-service#178), signed as `/send` is, or with the key as a bearer over `binding`. Nothing is sent, no letter is logged and no quota is counted. It answers `{ ok: true, status, app }`, or `{ ok: false, status, error }` (`status: 0, error: "unreachable"` when mail-service cannot be reached).

## feedback

### `feedback.widget({ action?, type?, words? })`

The feedback form as HTML, with no script. It posts to the app's own road (`action`, default `/feedback`). It carries the `type` (default `suggestion`), the time it was drawn as `openedAt`, the honeypot `website` and the fields `note` and `email`. `words` holds the app's own `title`, `note`, `email` and `send` labels.

### `feedback.submit(request, { account?, extra? })`

The app's road for that form. It sends the form on to the feedback service's `POST /api/submit` as a server-sent form, with `x-feedback-sender` (the key) and `x-feedback-client-ip` (the `cf-connecting-ip` header), so the service caps each person by their own address. With no key, only `x-feedback-client-ip` goes, and the service caps on its shared bucket.

- `account` is the signed-in person, taken from the app's own session: `accountId`, `name`, `email`, `groupId`, `groupName`. Account fields typed into the form are dropped.
- The post is form data or a JSON body `{ type, fields, website, openedAt }`, the shape a page posting from script sends. A JSON body that does not parse answers `{ ok: false, status: 400 }` and sends nothing (#57).
- Only `note`, `email` and the declared `fields` are taken from the post; any other field is dropped.
- `extra` holds fields the app sets itself, such as `{ page }`, the page written from (#60). Each is capped at 4000 characters, and the account's fields still win.
- The honeypot and `openedAt` are passed on as they arrived. The feedback service judges them.
- It refuses a GET (`{ ok: false, status: 405 }`) and a post from another site (`{ ok: false, status: 403 }`), and sends nothing.
- It answers `{ ok: true }`, or `{ ok: false }` for any failure. Show the person a plain "try again" message, never the service's error.
- Trap (app-kit #17): a request handled outside a Worker carries no `cf-connecting-ip`, so no `x-feedback-client-ip` goes. The feedback service then stores the item without `sender_verified`, and its account fields read as typed by a guest. The same happens in a test. A caller off Cloudflare sets `cf-connecting-ip` on the request it passes to `submit`, set to the person's own address.

### `feedback.intake({ kind, type?, dedupe?, fields, cleared? })`

A machine post to feedback-service's intake door, `POST /api/intake` with `Authorization: Bearer <intakeKey>` (#65). It goes over `binding.fetch` where there is a binding. The body is `{ service, kind, type, dedupe, fields }`, with `state: "cleared"` for `cleared: true`. The shop's sale notice is the standing case: `{ kind: "sale", type: "sale", dedupe: <order number>, fields: { name, message } }`.

- It answers `{ ok, status, stored, id, updated, closed, demoted, kind, origin }`, or `{ ok: false, status, error, body }` on a refusal (`body` is the door's whole answer as text, unscrubbed, for the caller to scrub, #156; `status: 0, error: "unreachable"` with no body when the door cannot be reached).
- `stored` is true only when the door kept an item. Under the owner's ruling (feedback #130, #132), the door keeps only owner-news kinds, today only `sale`. Any other kind, or a post without a live credential (`demoted: true`), gets `ok: true` back but is stored nowhere. A machine alert has no home here: report a breakage with `problems.report`.
- A repeat under the same `dedupe` updates the one open item (`updated: true`). `cleared: true` closes it (`closed: true`).

### `feedback.check()`

Proves feedback-service takes this app's sender key, for the smoke (#131). It posts `{ service }` with `x-feedback-sender` to `POST /api/submit/check` (derickca/feedback#283). That stores nothing and counts no rate limit. It answers `{ ok, status, senderVerified }`, with `ok` true only when `senderVerified` is true. A missing or wrong key is red, and so is a service that is down (`status: 0, error: "unreachable"` when it cannot be reached).

## search

### `search.notify(urls)`

Tells the search engines about pages that are new or changed, for an app that publishes from JavaScript: a Worker at run time or a Node build step (spec 02, "services/search"). It sends on search-discovery's one road, the request search-discovery's `search-notify.py` makes, so one page never travels two roads: `POST https://api.indexnow.org/indexnow` with `{ host, key, keyLocation, urlList }`. Python build steps keep calling search-discovery's road as they do; this adds no tool to them.

```js
const svc = init({ product: "example-app",
  search: { key: env.INDEXNOW_KEY, host: "example.test", db: env.DB, problem: (p) => logProblem(p) } });
await svc.search.notify(["https://example.test/new-page"]);
```

A Node build step with no database (a static site's deploy step) passes `sent` in place of `db`:

```js
import { init, memorySent } from "./services/index.js";
const svc = init({ product: "example-app",
  search: { key: process.env.INDEXNOW_KEY, host: "example.test", sent: memorySent(), problem: (p) => console.error(p) } });
```

| Field | Required | What it is |
| --- | --- | --- |
| `key` | yes | The site's IndexNow key, as search-discovery's `keys.md` records it. Public by design. |
| `host` | yes | The bare host name, like `example.test`. Every URL must be `https` on it. |
| `db` | unless `sent` | The app's D1, holding `services/migrations` (the `search_sent` table). The default day's list. |
| `sent` | no | The day's list as two calls, `has(url, day)` and `add(urls, day)`, each may answer a promise; `day` is `YYYY-MM-DD` (UTC). Replaces `db`. `memorySent()` is one held in memory that only drops repeats within one run: a deploy sends each changed page once, so that is enough for a build step. |
| `keyFileAttempts` | no | How many times to try `<key>.txt` before failing `key_file`, from 1 to 30. Default 1. A deploy step sending right after the deploy sets more, because the file may still be propagating. |
| `keyFileWaitMs` | no | Milliseconds between those tries. Default 5,000. |
| `problem(entry)` | yes | Where a failed send is told, once per call. Wire it to the app's problem log, so it shows in the `errors` answer `problems.report` builds. |

- Up to 10,000 URLs a call; more throws, and nothing is sent. List new pages before changed ones: the list is sent in its own order.
- A URL already sent that day (UTC) is dropped. The day's list is `search_sent`, one row per URL (read once a call), written only when IndexNow accepts the batch, and an earlier day's rows are cleared on each send. With `sent`, `has` is asked once for each distinct URL and `add` is called only with an accepted batch.
- The app still serves `<key>.txt` at its host root. The kit checks it answers 200 with the key before sending, `keyFileAttempts` times at most.
- A bad URL or list throws. Every other failure is told to `problem` as `{ code: "search_notify_failed", product, host, reason, status, count, at }`, and nothing is recorded, so a retry sends again.

It answers one of these:

| Answer | When |
| --- | --- |
| `{ ok: true, status: 200 or 202, sent, dropped }` | IndexNow accepted the batch. |
| `{ ok: true, status: 0, sent: 0, dropped }` | Every URL was already sent today. Nothing was sent. |
| `{ ok: false, status, error: "key_file", sent: 0, dropped }` | `<key>.txt` did not answer with the key. Nothing was sent. |
| `{ ok: false, status, error: "refused", sent: 0, dropped }` | IndexNow answered anything but 200 or 202 (400, 403, 422, 429). |
| `{ ok: false, status: 0, error: "unreachable", sent: 0, dropped }` | IndexNow gave no answer. |

## log

Central logging (agents-policy `docs/architecture/central-logging`). Init with `log: { logging, queue }`: `logging` is the product's `logging.json` (`{ signatures: [...], actions: { action: audience } }`), `queue` is its `audit-<product>` Queue binding. Add `read: { key, url }` (or `read: { key, binding }` for a service binding to the audit store) to read events back with `log.read`. The kit never sends a message body or free text: an error is logged by its name only, and account ids are allowed.

The one `console.error` line `log.error` writes is JSON with these fixed field names (`LOG_FIELDS` in `services/log.js`); the watcher's Workers Observability query filters on them: `level` ("error"), `product`, `signature`, `where`, `accountId`, `requestId`, `errName`. A name not in `logging.json` is written as `unnamed`, with the name it tried in `attempted`. Names the kit writes itself need no listing: `unnamed`, `unhandled`, `watch.planted`, `audit.refused`, `audit.send_failed`.

### `log.error({ signature, where, accountId?, requestId?, err? })`

Writes one line. `where` is the route or job name. `requestId` is generated when the app has none. At most 100 lines a minute per signature per isolate; the rest are dropped. A missing `signature` or `where` throws.

### `log.audit({ action, target?, orgId?, audience, detail?, actor?, requestId? })`

Queues one event on the product's queue and resolves `true`, or `false`; it never throws and never waits on the store. The kit sets `event_id`; the store stamps the time and takes the product from the queue. An `action` off the `logging.json` list, or an `audience` that differs from the list's, is refused and logged as `audit.refused`. A failed send is tried 3 times, then reported as `audit.send_failed` at most once a minute.

### `log.planted()`

The product's daily cron calls it: writes the `watch.planted` error line and the `watch.planted` platform audit event, so the watcher can prove it is reading.

### `log.read({ scope, account?, org?, actingAccount?, product?, action?, since?, limit?, before? })`

Reads the audit store's `GET /events` (MemberSpark `service/src/auditstore.js`) with the `log.read` key and the acting account in `X-Audit-Account`; resolves `{ events, next }`, newest first, `next` a cursor for `before` or `null`. `scope` is `personal` (needs `account`: that person's rows), `organization` (needs `org` and `actingAccount`, who must be a current owner or admin: the store checks it at every read) or `all` (the admin key; needs `actingAccount`; `product`, `org`, `account`, `action` and `since` narrow it, and the store logs an `audit.read_personal` event for each person read). `limit` is 1 to 200 (default 50). A malformed ask throws `TypeError` before any request; a refusal (400, 401, 403, 405) or an unreachable store throws `AuditReadError` with `status` (0 when unreachable) and the store's own word, never the key. With no `log.read` block it throws `TypeError` saying so.

### `log.readAll(params, { max? })`

`log.read` followed through `next` until the store has no more or `max` events (default 1000) are held; resolves the events array.

### `log.check()`

For the product's tests and deploy check: throws if the queue binding is missing. (A malformed `logging.json` throws at `init`.) A live request is never failed by a missing binding.

### `log.wrap({ fetch?, scheduled?, queue? })`

Returns the handlers with each guarded: a throw is logged as `unhandled` (`where` is `fetch GET /path`, `scheduled <cron>` or `queue <name>`) and rethrown.

### `log.wrapObject(Class)`

Returns a subclass of a Durable Object class with every prototype method guarded the same way (`where` is `Class.method`).

### The deploy check: `services/log-check.mjs`

Run in the app's deploy, before it ships: `node vendor/app-kit/services/log-check.mjs --product <name> --logging logging.json --wrangler wrangler.toml [--source worker/index.js ...]`. It proves `logging.json` is well-formed (signatures a list of unique names, each action mapped to `personal`, `organization` or `platform`), the wrangler config (`.toml`, or `.json`/`.jsonc`) binds `audit-<product>` as a queue producer, and a daily cron line stands (fixed minute and hour, every day, like `17 9 * * *`) for `log.planted()`; with `--source`, that one named file calls `.planted(`. Exit 0 clean, 1 with each failure on stderr, 2 for a bad command line. It reads files and changes nothing.

## stats, problems and release: the centre's door questions

The centre does not take pushed summaries any more (MemberSpark #1511). It asks each product's operator door the standing questions `adoption`, `errors` and `test_standing` (MemberSpark `docs/spec/operator-doors.md`). These calls build and check the product's answer, in the contract's own field names. Each one adds `judged_at` (now, unless given). An unknown field or a wrong kind throws, so a mistake fails in the app's own tests and never at the centre. The door itself (checking the call's credential and assertion, and writing to the audit log before answering) is the product's own build.

### `stats.report({ accounts_standing, new_day?, new_week?, new_month?, active_day?, active_week?, active_month?, active_figure?, judged_at? })`

The `adoption` answer. `accounts_standing` is required: a count, or the words `not applicable` for a product with no accounts of its own. Every other figure is a count. `active_figure` is `{ name, day, week, month }`, all required.

### `stats.credentialMatches(request)`

True when the request's `Authorization: Bearer` value is the door credential: the `stats.key` value, or the value whose SHA-256 is `stats.keyHash`. It compares hashes, so the check takes the same time however much matches. With neither given to init, it throws. It checks only the credential; the door must still check the assertion.

### `problems.report({ log_state, window_start, window_end, window_total, previous_window_total?, newest_at?, signatures?, judged_at? })`

The `errors` answer. Times are ISO strings. `log_state` is `present` or `none`; with `none` the totals are 0 and there are no signatures. Each signature is `{ signature, count, previous_count, first_seen, last_seen }`, all required, with `log` (one of `server`, `client`, `workers`, `pipeline`) where the product names it.

### `release.record({ run, result?, at?, checks? })`

One Release Review run, checked as the product records it. `run` is the run's own id. `result` (`pass` or `fail`) and `at` stand together; an open run has neither. `checks` is a list of `{ name, ok }`, with `statement`, or with `detail`, `expected` and `got`. It answers the run's entry in the door's `runs` shape: `{ run, result?, at?, detail?: { checks } }`.

### `release.standing(runs)`

The Release Review group row for `test_standing`, built from the product's recorded runs: `{ group: "Release Review", kind: "event", finishes, newest_finish_at?, result?, at?, detail?, runs }`. The marks come from the newest finish. `runs` lists every open run, then at least the newest thirty finishes and every finish of the last thirty days.

### `release.answer(groups)`

The whole `test_standing` answer, `{ groups, judged_at }`. It checks each group row: `group`, `kind` (`daily`, `hourly`, `interval` or `event`) and `finishes` are required, and `period_seconds` is required for an interval group.

## smoke

### `smoke({ base, roads?, checks?, fetch? })` from `services/smoke.js`

The adoption smoke (#76). Run it after every deploy against the live copy, and fail the deploy when it is red. An adoption is not done until it passes. It makes one call per road the app names, and none of them writes:

| Road | Call | Passes when |
| --- | --- | --- |
| `signin: true` | `GET /auth/memberspark/complete.js` | 200, served as a script |
| `signin: true` | `GET /auth/memberspark/sign-in` | 302 with a `location` |
| `feedback: "/feedback"` | `POST` the app's own feedback road, with the honeypot `website` filled | 2xx or 3xx |

The feedback service answers a filled honeypot as sent and stores nothing. So the call proves that the road is up and the service can be reached, but not that the key is right. A road that answers 5xx fails the smoke, so it fails the deploy instead of a person's first request (dinnertips#128). A missing feedback key no longer answers 5xx (#79): the post goes on the shared bucket. Only the key check below shows that.

`checks` holds the key checks (#131), each a function run where the keys are, such as `{ "feedback key": () => kit.feedback.check(), mail: () => kit.mail.check() }`. Each check is one result row. A check that answers `ok: false` or throws fails the smoke. `roads` or `checks` must name at least one.

It answers `{ ok, results: [{ road, ok, status?, said? }] }` and never throws for a failed call. From a deploy step:

```
node services/smoke.mjs https://app.example.test signin feedback=/feedback feedback-key=example-app mail=example-app
```

prints the answer and exits 1 when any road failed. `feedback-key=` and `mail=` name the app as the service knows it, and check the keys in the step's own env: `FEEDBACK_SENDER_KEY` and `MAIL_APP_KEY`. A key missing from the step is a red row.

Trap: until feedback-service and mail-service are deployed with these check roads, `feedback-key=` and `mail=` are red against the live services.
