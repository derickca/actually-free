// The operator door for MemberSpark Admin (issue #55), on
// the fleet operator contract (MemberSpark docs/spec/
// operator-doors.md). Since issue #63 the door itself is
// app-kit's ops/ kit (vendor/app-kit/ops/ops.js): the
// credential, the call's shape, the assertion and its three
// shapes, the admission table, the audit line written first
// and the answer envelope are all the kit's. This file holds
// only what is this product's own:
//
// - The dark face. While no credential stands placed, every
//   call answers the site's ordinary 404 page — the same
//   bytes Pages serves for any missing page — so the door
//   does not confirm it exists; a non-POST call answers the
//   same face with the credential placed.
// - The settings the kit reads, from this product's own
//   placements: the OPERATOR_DOOR_SECRET placement is the
//   door's credential, the product id is actually-free, and
//   the issuer is MemberSpark's unless the env names another.
// - The per-product questions are about this product alone:
//   a call naming any other subject for one of them is a
//   request-shape refusal, before any assertion work.
// - The audit line goes to the product's own audit log
//   (AF_LOGS, functions/lib/operator-log.js). For
//   explain_finding — the contract's one question that
//   writes — the line is the finding entry itself, under the
//   act name finding-explained. No act is named for this
//   product, so an act's line is its refusal entry, and the
//   kit then refuses it as an unknown shape.
// - The hooks: explain_finding, and the five per-product
//   questions (errors, audit, backups, test_standing,
//   adoption) composed live from the product's own records by
//   functions/lib/operator-standing.js. The three standing
//   answers go out through app-kit's services checks (issue
//   #58), so a malformed answer throws in this product's own
//   suites and never reaches the centre.
// - Refused calls write a best-effort entry to the door's
//   refusal log; no answer ever changes for that write.
//
// The kit's key-set fetch rides a seam (env.__OPERATOR_FETCH)
// the suites use to stand a stub centre; production env never
// carries it.
import { ops, createOps } from "../../vendor/app-kit/ops/ops.js";
import { init as servicesInit } from "../../vendor/app-kit/services/index.js";
import {
  OPERATOR_PRODUCT_ID,
  recordOperatorLookup,
  recordFindingExplanation,
  recordOperatorRefusal,
  listFamily,
  listFamilyKeys,
} from "../lib/operator-log.js";
import {
  buildErrorsAnswer,
  buildAuditAnswer,
  buildBackupsAnswer,
  buildTestStandingAnswer,
  buildAdoptionAnswer,
  AUDIT_FAMILIES,
} from "../lib/operator-standing.js";
import { NOT_FOUND_HTML } from "../lib/not-found-page.js";

const NO_STORE = { "cache-control": "no-store" };
const DEFAULT_ISSUER = "https://api.memberspark.ca";
const PRODUCT_QUESTIONS = new Set([
  "errors",
  "audit",
  "backups",
  "test_standing",
  "adoption",
]);

// No act is named for this product, so no act hook stands and
// nothing is ever confirmed; the kit still asks for a store.
const NO_ACTS = {
  async get() {
    return null;
  },
  async putConfirmed() {},
};

// One door per fetch seam, so a suite's stub centre keeps its
// key set across calls the way the isolate's own door does.
const seamDoors = new WeakMap();
function doorFor(env) {
  const seam = env.__OPERATOR_FETCH;
  if (typeof seam !== "function") return ops;
  let door = seamDoors.get(seam);
  if (!door) {
    door = createOps({ fetch: seam });
    seamDoors.set(seam, door);
  }
  return door;
}

// The dark face: the site's ordinary 404 page, byte for
// byte, so the door reads as no door at all.
function notFoundResponse() {
  return new Response(NOT_FOUND_HTML, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE },
  });
}

function withNoStore(res) {
  const headers = new Headers(res.headers);
  headers.set("cache-control", "no-store");
  return new Response(res.body, { status: res.status, headers });
}

// The refusal log's fixed word for a refusal the kit answered,
// or null for an answer that is not a refusal.
async function refusalWord(res, call) {
  if (res.status < 400) return null;
  let body = {};
  try {
    body = await res.clone().json();
  } catch {}
  if (res.status === 401) {
    return body.reason === "credential" ? "credential" : "assertion";
  }
  if (res.status === 403) {
    return body.reason === "not a contract shape" ? "question" : "assertion";
  }
  if (res.status === 400) {
    if (body.error === "unknown_shape") {
      // An act's audit line was its refusal entry already.
      return call && call.act !== undefined ? null : "question";
    }
    return "shape";
  }
  return null;
}

function hooksFor(env, secret) {
  const svc = () =>
    servicesInit({ product: OPERATOR_PRODUCT_ID, stats: { key: secret } });
  return {
    acts: NO_ACTS,
    async writeAuditLine(entry) {
      if (entry.kind === "operator_act") {
        return recordOperatorRefusal(env, { reason: "act" });
      }
      if (entry.name === "explain_finding") {
        return recordFindingExplanation(env, {
          by: entry.actor,
          target: entry.subject,
          explanation: entry.fields.explanation,
          at: entry.at,
        });
      }
      return recordOperatorLookup(env, {
        by: entry.actor,
        subject: entry.subject,
        question: entry.name,
        road: entry.road,
        at: entry.at,
      });
    },
    async explain_finding() {
      return { recorded: true };
    },
    async errors() {
      const held = await listFamily(env, "site-error");
      return svc().problems.report(
        buildErrorsAnswer(held.map((h) => h.entry), new Date())
      );
    },
    async auditStanding(call) {
      const gathered = {};
      for (const [, prefix] of AUDIT_FAMILIES) {
        const [held, keys] = await Promise.all([
          listFamily(env, prefix),
          listFamilyKeys(env, prefix),
        ]);
        gathered[prefix] = { entries: held.map((h) => h.entry), keys };
      }
      // The contract's hour form rides the body: a window
      // field naming "hour" asks for the last closed hour in
      // the same shape; no field, or one naming "day", asks
      // for the newest closed day.
      return buildAuditAnswer(gathered, new Date(), {
        window: call.fields.window,
      });
    },
    async backups() {
      return buildBackupsAnswer(new Date());
    },
    async test_standing() {
      const held = await listFamily(env, "test-run");
      const answer = buildTestStandingAnswer(
        held.map((h) => h.entry),
        new Date()
      );
      return svc().release.answer(answer.groups);
    },
    async adoption() {
      return svc().stats.report(buildAdoptionAnswer(new Date()));
    },
  };
}

export async function onRequest(context) {
  const env = context.env || {};
  const secret = env.OPERATOR_DOOR_SECRET || "";
  if (!secret) return notFoundResponse();
  const request = context.request;
  if (request.method !== "POST") return notFoundResponse();

  const text = await request.text();
  let call = null;
  try {
    call = JSON.parse(text);
  } catch {}
  // The per-product questions are about this product alone.
  if (
    call &&
    typeof call === "object" &&
    PRODUCT_QUESTIONS.has(call.question) &&
    call.subject !== OPERATOR_PRODUCT_ID &&
    request.headers.get("authorization") === "Bearer " + secret
  ) {
    await recordOperatorRefusal(env, { reason: "shape" });
    return withNoStore(Response.json({ error: "bad_request", reason: "subject" }, { status: 400 }));
  }

  const kitEnv = {
    MEMBERSPARK_ISSUER: (env.MEMBERSPARK_ISSUER || DEFAULT_ISSUER).replace(/\/$/, ""),
    PRODUCT_ID: OPERATOR_PRODUCT_ID,
    OPERATOR_DOOR_KEY: secret,
  };
  const res = await doorFor(env).handle(
    new Request(request.url, { method: "POST", headers: request.headers, body: text }),
    kitEnv,
    hooksFor(env, secret)
  );
  const word = await refusalWord(res, call);
  if (word) await recordOperatorRefusal(env, { reason: word });
  return withNoStore(res);
}
