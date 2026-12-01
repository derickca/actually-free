# app-kit ops/

The operator door to MemberSpark Admin, in full (Spec 2, "ops/"). MemberSpark `docs/spec/operator-doors.md` is the contract; this kit defers to it on every detail. Plain Web-standard JavaScript that imports nothing: it runs in a Worker and in Node 22.

`opsCovers` stays exported from `signin-memberspark`. The door makes the same judgement on an owner session's `ops` claim itself (step 4a below), so `ops/` still imports nothing.

## Use

```js
import { ops, d1ActsStore } from "./ops/ops.js";

// the door's own route, e.g. POST /operator/door
return ops.handle(request, env, {
  writeAuditLine: (entry) => audit.write(entry),
  acts: d1ActsStore(env.DB),
  isTestAccount: (subject) => placedTestAccounts.has(subject),
  explain_finding: async (call) => { /* record call.fields.explanation */ return { recorded: true }; },
  errors: async () => standing.errors(),
  auditStanding: async (call) => standing.audit(call.fields.window),
  erase: async (call) => ({ state: "confirmed", detail: "erased" }),
  suspend: async () => ({ state: "outstanding", detail: "no suspension of our own" }),
});
```

`ops` is one door per isolate: its JWKS is kept there. `createOps({ fetch, now })` makes another, for tests.

On Pages or Workers a burst of fresh isolates would each read the centre for the JWKS. `createOps({ keyStore })` shares it (app-kit #117): `keyStore` is `{ get(issuer), put(issuer, { keys, at }) }`, and `cacheKeyStore(caches.default)`, exported beside `ops`, is one over the Cache API, holding the set five minutes. A fresh isolate takes a set under an hour old from the store; an unknown `kid`'s look-again goes past the store to the centre and puts what it read. A store that throws is a miss.

```js
import { createOps, cacheKeyStore } from "./ops/ops.js";
const door = createOps({ keyStore: cacheKeyStore(caches.default) }); // once, at module level
```

## Configuration (`env`)

| Name | What it is |
|---|---|
| `MEMBERSPARK_ISSUER` | The centre's issuer. The kit reads the JWKS named by its discovery document, keeps it an hour, and re-reads it for an unknown `kid` at most once a minute (#1153). |
| `PRODUCT_ID` | The assertion's `aud`. |
| `OPERATOR_DOOR_KEY` | The plain door credential the centre sends as `Authorization: Bearer`. |
| `OPERATOR_DOOR_CREDENTIAL_HASH` | Or the credential's SHA-256 hex, for an app that holds only the hash (app-kit #103). The bearer's digest is compared in constant time; a value that is not 64 hex characters keeps the door shut. With both set, the bearer must match both. With neither, the door never opens. |

## What `handle` checks, in order

1. POST only (405).
2. The credential (401 `{ error: "refused", reason: "credential" }`).
3. The body's shape: a question (`lookup_id`, `question`) or an act (`act_id`, `act`), with `subject`, `assertion`, and the fields the contract names for that call; `explanation` is 1 to 2,000 characters and not blank; the catalogue's closed words hold (`erase`'s `basis` is `own request` or `owner decision`, `merge`'s is `same address` or `operator basis`, `audit`'s `window` is `day` or `hour`); a standing question's `subject` is `PRODUCT_ID`; `order_queue` may carry `subject: null`, as the centre sends it, and its assertion then names `order_queue` as its subject, which hooks and the audit line see as the call's subject (app-kit #114) (400 `{ error: "bad_request", reason: <field> }`, app-kit #113). A name the contract does not carry is refused (403, `not a contract shape`).
4. The assertion: ES256, typ `ms-operator-assertion`, signed by a key in the centre's JWKS, `iss`, `aud`, `exp` within 60 seconds, `jti` equal to the call's id, `q` and `subject` equal to the body. Its shape: an owner session (`sid` a string), the centre as itself (`sub` `system`, `sid` present and null), or the machinery proof (`sub` `machinery:machinery-acts`, no `sid`, a `scope` list). Anything else is 401 `assertion`.
4a. An owner session's Ops claim (app-kit #104): the centre mints `ops` on the assertion from the person's ops grants (MemberSpark #1325). The door admits an owner session only when `ops` is the word `all` or a list naming `PRODUCT_ID`, judged as `opsCovers` judges it. An absent claim, or a list without this product, is 401 `{ error: "refused", reason: "ops" }`, with no audit line. The centre as itself and the machinery proof carry no `ops`, and are not judged on one.
5. The admission table, `ADMISSION`, copied from the contract: the system shape only for the group questions, `group_news`, `group_first_use` and the standing questions, which the owner session asks too (app-kit #107); the machinery proof only for `note`; the owner session for the rest (403 `shape not admitted`). A machinery fire also needs this product in `scope` and `isTestAccount(subject)` true (403).
5a. The product's own rules (app-kit #113): `hooks.refuse(call)`, when given, gets the hook call (`actor` and `road` included) and returns `refusal(...)` or nothing. A refusal, returned or thrown, is answered with nothing written and nothing run; any other value is 500 `bad_answer`. This is where a product refuses a person or listing it does not hold, a note over its own cap, or an address it cannot carry.
6. The audit line, through `writeAuditLine(entry)`, before any answer is sent. A question's hook runs beside the write, and the door waits on both (app-kit #116); an act and `explain_finding` run only once it is written. A throw or `false` answers 503 `audit not written`, whatever the hook answered, and no act or `explain_finding` runs. The entry is `{ at, kind, road, actor, name, id, subject, fields }`, `kind` `operator_lookup` or `operator_act`, `road` `admin`, `centre` or `machinery`.
7. The hook named after the call; `audit` goes to `auditStanding`. No hook answers 400 `{ error: "unknown_shape" }`, after the audit line.
8. An act: a stored confirmed `act_id` returns its stored answer and does not run again; otherwise the hook runs, once per `act_id` in the isolate and, through the store's `claim`, across isolates, and a `confirmed` answer is stored with `putConfirmed`. An `outstanding` act is not stored and runs again on a retry. A hook answer that is not `{ state, detail? }` answers 500 `bad_answer`.
9. The answer: 200 `{ answered_at, audit: { written: true, at }, answer }`. A standing answer (`errors`, `audit`, `backups`, `test_standing`, `adoption`, `test_account_signins`) without `judged_at` was composed live, as the contract's freshness marks put it, and gets the time its hook answered, not the audit time (app-kit #118). A hook that answers from a stored judgement carries that judgement's own `judged_at`. A hook with no record behind it - `adoption` before any adoption count stands - refuses, `refusal(404, { reason: "no adoption record" })`, so no answer claims a judgement nothing made.

## Hooks

A hook that cannot answer refuses (app-kit #112): it returns or throws `refusal(status, { error, reason })`, exported beside `ops`. The door answers `status` with `{ error, reason }`, after the audit line, as the contract wants. `error` defaults to `refused`. The status is 4xx or 5xx, never 401, which is the kit's own; `refusal` throws a `TypeError` otherwise. An act's refusal stores nothing, so a retry runs again. Only `refusal()` makes one, so no answer of the product's is read as a refusal by its shape.

```js
import { ops, refusal } from "./ops/ops.js";
auditStanding: async () => fold ?? refusal(503, { reason: "unavailable" }),
listing: async (call) => rows.get(call.subject) ?? refusal(404, { error: "not_found", reason: "subject" }),
```

`hooks.refused(refusal)`, when given, hears every answer but a 200 before it goes (app-kit #115): the kit's own refusals, a product's `refusal(...)` and a 500. It gets `{ status, error, reason }` and, once the body was read, `{ kind, name, q, id, subject }`. The assertion and the fields are never handed on. A throw there changes no answer.

Each question or act hook gets `{ kind, name, id, subject, actor, road, fields }`. `fields` are the body's own fields past the call's ids: the explanation, an act's `reason`, and the act's catalogue fields (`basis`, `text`, `survivor`, `org`, ...).

`services/` builds the standing answers (`stats.report`, `problems.report`, `release.answer`); a door hook may return them.

## The acts store

Two calls: `get(act_id)` returns `{ act, state: "confirmed", detail, at }` or `null`; `putConfirmed(act_id, act, detail, at)` stores the first confirmation and ignores a second. Two more hold an act while it runs (app-kit #96): `claim(act_id, act, at, before)` returns `true` when this call now holds the act (no claim stood, or the standing one is older than `before`), and `release(act_id)` lets it go. `d1ActsStore(db)` keeps confirmations in `ops_acts` and claims in `ops_act_claims` (`migrations/0001_ops_acts.sql`, `0002_ops_act_claims.sql`). An app whose data lives elsewhere supplies the calls.

With `claim`, one `act_id` runs once across isolates: a second fire while the first runs answers `{ state: "outstanding", detail: "the act is running on another call" }` and runs nothing, and the contract's retry then gets the stored confirmation. The claim goes when the act answers outstanding, answers badly or throws; one left by an isolate that died is taken over after fifteen minutes. A store without `claim` is guarded inside one isolate only: two fires reaching two isolates at the same moment can both run.

## The admin-place guard

`adminPlaceGuard({ session, admits, notFound })` (`ops/guard.js`, app-kit #157) is the one guard an app calls for every admin place. `await guard(request, place)` is `null` for a signed-in admin of `place`, and otherwise the app's own `notFound(request)` response: signed out, signed in without the role, or a session lookup that fails. Nothing else is sent (no sign-in page, no redirect). The not-found page runs `checkArrival` like every page, so an admin the automatic sign-in signs in is admitted when it returns.
