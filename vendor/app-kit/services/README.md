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
| `mail` | `senderName` | yes | The sender's name, sent as `from_name` and printed in the footer. |
| `mail` | `mailingAddress` | yes | The sender's mailing address, printed in the footer. |
| `mail` | `feedbackUrl` | yes | The feedback link printed in the footer. |
| `mail` | `optionalKinds` | no | The kinds registered as optional. Each needs `consent: true` on the call. |
| `mail` | `signInKinds` | no | The kinds `sendSignInLink` may send. Default `["sign-in-link"]`. |
| `mail` | `app` | no | The mail-service app name (`X-Mail-App`). Default: `product`. |
| `mail` | `binding` | no | A service binding to mail-service. With one, the key rides as a bearer token; without, every call is signed over HTTPS. |
| `mail` | `url` | no | mail-service's address. Default `https://mail.certifiable.media`. |
| `mail` | `direct(message)` | no | The app's direct provider, today's break-glass road for sign-in mail. |
| `mail` | `alarm(event)` | no | Called whenever the break-glass road is taken. Wire it to the app's problem log. |
| `feedback` | `key` | yes | The app's feedback sender secret, sent as `x-feedback-sender`. |
| `feedback` | `service` | no | The feedback service key. Default: `product`. |
| `feedback` | `url` | no | Default `https://feedback.certifiable.media`. |
| `stats` | `key` | yes | The operator-door credential the centre sends as a bearer token. |
| `search` | `key`, `host`, `problem`, and `db` or `sent` | yes | See [search](#search). |

## mail

### `mail.send({ to, from?, kind, subject, text, html?, idempotencyKey, replyTo?, consent? })`

Sends through mail-service's `POST /send`. The kit maps the call onto mail-service's fields: `idempotencyKey` becomes `idempotency_key`, `replyTo` becomes `reply_to`, and `senderName` rides as `from_name`.

- `idempotencyKey` is required. A call without one throws, and nothing is sent. A retry with the same key is answered as a duplicate and is never sent twice.
- The kit appends one footer to `text`, and to `html` before `</body>` where there is one: the sender name, the mailing address and the feedback link. This is the fleet's one footer; do not add your own.
- For a kind in `optionalKinds`, the kit refuses to send unless the call passes `consent: true`. Essential kinds need no consent. Suppressions stay mail-service's own.

It answers one of these:

| Answer | When |
| --- | --- |
| `{ ok: true, status: 202, id, state: "queued", duplicate: false }` | Accepted. |
| `{ ok: true, status: 200, id, state, duplicate: true }` | The key was used before; nothing new is sent. |
| `{ ok: false, status: 0, refused: "consent" }` | An optional kind without `consent: true`. Nothing was sent. |
| `{ ok: false, status, error }` | mail-service refused, passed straight through: 400 shape, 401 key, 403 a kind or from-address not on the key, 413 size, 422 suppressed, 429 quota. |
| `{ ok: false, status, error: "unreachable" }` | No answer, or 502/503/504. `send` never falls back. |

### `mail.sendSignInLink({ to, subject, text, html?, idempotencyKey, kind? })`

The same send, for sign-in kinds only (`kind` defaults to `sign-in-link`). When mail-service answers, including a refusal, its answer stands, with `via: "mail-service"`. When it cannot be reached (no answer, or 502/503/504), the kit:

1. calls `alarm({ event: "mail_service_unreachable", product, kind, status, fallback })`, which never names the person;
2. sends through `direct({ to, from, subject, text, html?, kind })`, with the footer, and answers `{ ok: true, via: "direct" }`; or, with no `direct`, answers `{ ok: false, via: "none" }`.

## feedback

### `feedback.widget({ action?, type?, words? })`

The feedback form as HTML, with no script. It posts to the app's own road (`action`, default `/feedback`). It carries the `type` (default `suggestion`), the time it was drawn as `openedAt`, the honeypot `website` and the fields `note` and `email`. `words` holds the app's own `title`, `note`, `email` and `send` labels.

### `feedback.submit(request, { account? })`

The app's road for that form. It sends the form on to the feedback service's `POST /api/submit` as a server-sent form, with `x-feedback-sender` (the key) and `x-feedback-client-ip` (the `cf-connecting-ip` header), so the service caps each person by their own address.

- `account` is the signed-in person, taken from the app's own session: `accountId`, `name`, `email`, `groupId`, `groupName`. Account fields typed into the form are dropped.
- The honeypot and `openedAt` are passed on as they arrived. The feedback service judges them.
- It refuses a GET (`{ ok: false, status: 405 }`) and a post from another site (`{ ok: false, status: 403 }`), and sends nothing.
- It answers `{ ok: true }`, or `{ ok: false }` for any failure. Show the person a plain "try again" message, never the service's error.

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
| `problem(entry)` | yes | Where a failed send is told, once per call. Wire it to the app's problem log, so it shows in the `errors` answer `problems.report` builds. |

- Up to 10,000 URLs a call; more throws, and nothing is sent. List new pages before changed ones: the list is sent in its own order.
- A URL already sent that day (UTC) is dropped. The day's list is `search_sent`, one row per URL (read once a call), written only when IndexNow accepts the batch, and an earlier day's rows are cleared on each send. With `sent`, `has` is asked once for each distinct URL and `add` is called only with an accepted batch.
- The app still serves `<key>.txt` at its host root. The kit checks it answers 200 with the key before sending.
- A bad URL or list throws. Every other failure is told to `problem` as `{ code: "search_notify_failed", product, host, reason, status, count, at }`, and nothing is recorded, so a retry sends again.

It answers one of these:

| Answer | When |
| --- | --- |
| `{ ok: true, status: 200 or 202, sent, dropped }` | IndexNow accepted the batch. |
| `{ ok: true, status: 0, sent: 0, dropped }` | Every URL was already sent today. Nothing was sent. |
| `{ ok: false, status, error: "key_file", sent: 0, dropped }` | `<key>.txt` did not answer with the key. Nothing was sent. |
| `{ ok: false, status, error: "refused", sent: 0, dropped }` | IndexNow answered anything but 200 or 202 (400, 403, 422, 429). |
| `{ ok: false, status: 0, error: "unreachable", sent: 0, dropped }` | IndexNow gave no answer. |

## stats, problems and release: the centre's door questions

The centre does not take pushed summaries any more (MemberSpark #1511). It asks each product's operator door the standing questions `adoption`, `errors` and `test_standing` (MemberSpark `docs/spec/operator-doors.md`). These calls build and check the product's answer, in the contract's own field names. Each one adds `judged_at` (now, unless given). An unknown field or a wrong kind throws, so a mistake fails in the app's own tests and never at the centre. The door itself (checking the call's credential and assertion, and writing to the audit log before answering) is the product's own build.

### `stats.report({ accounts_standing, new_day?, new_week?, new_month?, active_day?, active_week?, active_month?, active_figure?, judged_at? })`

The `adoption` answer. `accounts_standing` is required: a count, or the words `not applicable` for a product with no accounts of its own. Every other figure is a count. `active_figure` is `{ name, day, week, month }`, all required.

### `stats.credentialMatches(request)`

True when the request's `Authorization: Bearer` value is the `stats.key` door credential. It compares hashes, so the check takes the same time however much matches. It checks only the credential; the door must still check the assertion.

### `problems.report({ log_state, window_start, window_end, window_total, previous_window_total?, newest_at?, signatures?, judged_at? })`

The `errors` answer. Times are ISO strings. `log_state` is `present` or `none`; with `none` the totals are 0 and there are no signatures. Each signature is `{ signature, count, previous_count, first_seen, last_seen }`, all required, with `log` (one of `server`, `client`, `workers`, `pipeline`) where the product names it.

### `release.record({ run, result?, at?, checks? })`

One Release Review run, checked as the product records it. `run` is the run's own id. `result` (`pass` or `fail`) and `at` stand together; an open run has neither. `checks` is a list of `{ name, ok }`, with `statement`, or with `detail`, `expected` and `got`. It answers the run's entry in the door's `runs` shape: `{ run, result?, at?, detail?: { checks } }`.

### `release.standing(runs)`

The Release Review group row for `test_standing`, built from the product's recorded runs: `{ group: "Release Review", kind: "event", finishes, newest_finish_at?, result?, at?, detail?, runs }`. The marks come from the newest finish. `runs` lists every open run, then at least the newest thirty finishes and every finish of the last thirty days.

### `release.answer(groups)`

The whole `test_standing` answer, `{ groups, judged_at }`. It checks each group row: `group`, `kind` (`daily`, `hourly`, `interval` or `event`) and `finishes` are required, and `period_seconds` is required for an interval group.
