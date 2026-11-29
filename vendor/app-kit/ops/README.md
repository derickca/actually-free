# app-kit ops/

The operator door to MemberSpark Admin, in full (Spec 2, "ops/"). MemberSpark `docs/spec/operator-doors.md` is the contract; this kit defers to it on every detail. Plain Web-standard JavaScript that imports nothing: it runs in a Worker and in Node 22.

`opsCovers` is not here. It judges the sign-in claim, not the door, and stays in `signin-memberspark`.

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

## Configuration (`env`)

| Name | What it is |
|---|---|
| `MEMBERSPARK_ISSUER` | The centre's issuer. The kit reads the JWKS named by its discovery document, keeps it an hour, and re-reads it for an unknown `kid` at most once a minute (#1153). |
| `PRODUCT_ID` | The assertion's `aud`. |
| `OPERATOR_DOOR_KEY` | The plain door credential the centre sends as `Authorization: Bearer`. Unset, the door never opens. |

## What `handle` checks, in order

1. POST only (405).
2. The credential (401 `{ error: "refused", reason: "credential" }`).
3. The body's shape: a question (`lookup_id`, `question`) or an act (`act_id`, `act`), with `subject`, `assertion`, and the fields the contract names for that call; `explanation` is 1 to 2,000 characters (400 `bad_request`). A name the contract does not carry is refused (403, `not a contract shape`).
4. The assertion: ES256, typ `ms-operator-assertion`, signed by a key in the centre's JWKS, `iss`, `aud`, `exp` within 60 seconds, `jti` equal to the call's id, `q` and `subject` equal to the body. Its shape: an owner session (`sid` a string), the centre as itself (`sub` `system`, `sid` present and null), or the machinery proof (`sub` `machinery:machinery-acts`, no `sid`, a `scope` list). Anything else is 401 `assertion`.
5. The admission table, `ADMISSION`, copied from the contract: the system shape only for the group questions, `group_news`, `group_first_use` and the standing questions; the machinery proof only for `note`; the owner session for the rest (403 `shape not admitted`). A machinery fire also needs this product in `scope` and `isTestAccount(subject)` true (403).
6. The audit line, through `writeAuditLine(entry)`, before anything runs. A throw or `false` answers 503 `audit not written`, and nothing runs. The entry is `{ at, kind, road, actor, name, id, subject, fields }`, `kind` `operator_lookup` or `operator_act`, `road` `admin`, `centre` or `machinery`.
7. The hook named after the call; `audit` goes to `auditStanding`. No hook answers 400 `{ error: "unknown_shape" }`, after the audit line.
8. An act: a stored confirmed `act_id` returns its stored answer and does not run again; otherwise the hook runs, once per `act_id` in the isolate, and a `confirmed` answer is stored with `putConfirmed`. An `outstanding` act is not stored and runs again on a retry. A hook answer that is not `{ state, detail? }` answers 500 `bad_answer`.
9. The answer: 200 `{ answered_at, audit: { written: true, at }, answer }`. A standing answer (`errors`, `audit`, `backups`, `test_standing`, `adoption`, `test_account_signins`) without `judged_at` gets the time it was composed.

## Hooks

Each question or act hook gets `{ kind, name, id, subject, actor, road, fields }`. `fields` are the body's own fields past the call's ids: the explanation, an act's `reason`, and the act's catalogue fields (`basis`, `text`, `survivor`, `org`, ...).

`services/` builds the standing answers (`stats.report`, `problems.report`, `release.answer`); a door hook may return them.

## The acts store

Two calls: `get(act_id)` returns `{ act, state: "confirmed", detail, at }` or `null`; `putConfirmed(act_id, act, detail, at)` stores the first confirmation and ignores a second. `d1ActsStore(db)` keeps them in `ops_acts` (`migrations/0001_ops_acts.sql`). An app whose data lives elsewhere supplies the two calls.

The once-per-`act_id` guard against two fires at the same moment holds inside one isolate. Two fires reaching two isolates at the same moment can both run before either is stored; the contract's retries are sequential, and the first stored confirmation is the one every later retry gets (app-kit #96).
