// app-kit services: log.error, log.audit, log.planted and log.wrap, per the
// central-logging spec (agents-policy docs/architecture/central-logging).
// Errors are one console.error line, in Workers Logs, with the field names
// in LOG_FIELDS; the watcher's query filters on those names. Audit events go
// on the product's own queue (audit-<product>); the audit-store Worker
// stamps the time and takes the product from the queue, so neither is sent.
// A product never waits on the store and never fails a person's action
// because of it. No message bodies or free text reach a line: an error
// is logged by its name only.

export const LOG_FIELDS = Object.freeze(["level", "product", "signature", "where", "accountId", "requestId", "errName"]);
export const AUDIENCES = Object.freeze(["personal", "organization", "platform"]);
// Names the kit itself writes; every product may use them without listing.
export const BUILT_IN_SIGNATURES = Object.freeze(["unnamed", "unhandled", "watch.planted", "audit.refused", "audit.send_failed"]);
const PER_MINUTE = 100;
const TRIES = 3;
const MINUTE = 60_000;

export function checkLogging(logging) {
  if (!logging || !Array.isArray(logging.signatures) || logging.signatures.some((s) => typeof s !== "string" || !s)) {
    throw new TypeError("services.init: log.logging.signatures is a list of error names (logging.json).");
  }
  const actions = logging.actions;
  if (!actions || typeof actions !== "object" || Array.isArray(actions) || Object.values(actions).some((a) => !AUDIENCES.includes(a))) {
    throw new TypeError(`services.init: log.logging.actions maps each audited action to ${AUDIENCES.join(", ")} (logging.json).`);
  }
}

const SCOPES = ["personal", "organization", "all"];
const READ_MAX_LIMIT = 200;

export class AuditReadError extends Error {
  constructor(status, word) {
    super(`audit read failed (${status}): ${word}`);
    this.name = "AuditReadError";
    this.status = status;
  }
}

function checkRead(read) {
  if (read === undefined) return;
  if (!read || typeof read.key !== "string" || !read.key) throw new TypeError("services.init: log.read.key is the audit read key (a string).");
  if (read.binding !== undefined) {
    if (typeof read.binding?.fetch !== "function") throw new TypeError("services.init: log.read.binding is a service binding to the audit store, with fetch().");
  } else if (typeof read.url !== "string" || !/^https:\/\//.test(read.url)) {
    throw new TypeError("services.init: log.read.url is the audit store's https address (or pass log.read.binding).");
  }
}

export function logClient(product, config, { console: sink, now, nonce, sleep, fetch }) {
  checkLogging(config.logging);
  checkRead(config.read);
  const known = new Set([...BUILT_IN_SIGNATURES, ...config.logging.signatures]);
  const actions = { ...config.logging.actions, "watch.planted": "platform" };
  const counts = new Map(); // signature -> { minute, n }
  let failedMinute = -1;

  function write(fields) {
    sink.error(JSON.stringify(fields));
  }

  function line({ signature, where, accountId, requestId, err, extra }) {
    return {
      level: "error", product, signature, where,
      accountId: accountId ?? null, requestId: requestId ?? nonce(),
      errName: err ? String(err.name ?? "Error") : null, ...extra,
    };
  }

  function error({ signature, where, accountId, requestId, err } = {}) {
    if (typeof signature !== "string" || !signature) throw new TypeError("log.error: signature is required.");
    if (typeof where !== "string" || !where) throw new TypeError("log.error: where is required.");
    const named = known.has(signature);
    const used = named ? signature : "unnamed";
    const minute = Math.floor(now() / MINUTE);
    const c = counts.get(used);
    if (!c || c.minute !== minute) counts.set(used, { minute, n: 1 });
    else if (++c.n > PER_MINUTE) return;
    write(line({ signature: used, where, accountId, requestId, err, extra: named ? {} : { attempted: signature } }));
  }

  function check() {
    if (!config.queue || typeof config.queue.send !== "function") {
      throw new TypeError(`log.check: the audit queue binding (audit-${product}) is missing; bind log.queue to it.`);
    }
  }

  async function audit({ action, target, orgId, audience, detail, actor, requestId } = {}) {
    if (!Object.hasOwn(actions, action) || actions[action] !== audience) {
      error({ signature: "audit.refused", where: `audit ${String(action)}`, requestId });
      return false;
    }
    const event = {
      event_id: nonce(), request_id: requestId ?? nonce(), action, audience,
      actor: actor ?? product, target: target ?? null, orgId: orgId ?? null, detail: detail ?? {},
    };
    let last;
    for (let i = 0; i < TRIES; i++) {
      try {
        check();
        await config.queue.send(event);
        return true;
      } catch (err) {
        last = err;
        if (i < TRIES - 1) await sleep(100 * 2 ** i);
      }
    }
    const minute = Math.floor(now() / MINUTE);
    if (minute !== failedMinute) {
      failedMinute = minute;
      write(line({ signature: "audit.send_failed", where: `audit ${action}`, requestId: event.request_id, err: last, extra: {} }));
    }
    return false;
  }

  async function planted() {
    error({ signature: "watch.planted", where: "planted" });
    return audit({ action: "watch.planted", target: product, audience: "platform" });
  }

  const guard = (where, fn) => async function guarded(...args) {
    try {
      return await fn.apply(this, args);
    } catch (err) {
      error({ signature: "unhandled", where: typeof where === "function" ? where(args) : where, err });
      throw err;
    }
  };

  const WHERE = {
    fetch: ([request]) => `fetch ${request?.method ?? "GET"} ${request?.url ? new URL(request.url).pathname : "/"}`,
    scheduled: ([event]) => `scheduled ${event?.cron ?? ""}`.trim(),
    queue: ([batch]) => `queue ${batch?.queue ?? ""}`.trim(),
  };

  function wrap(handlers) {
    const out = { ...handlers };
    for (const [name, where] of Object.entries(WHERE)) if (typeof handlers[name] === "function") out[name] = guard(where, handlers[name]);
    return out;
  }

  // A Durable Object class: every method on its prototype is guarded.
  function wrapObject(Class) {
    const Wrapped = class extends Class {};
    for (const name of Object.getOwnPropertyNames(Class.prototype)) {
      const fn = Class.prototype[name];
      if (name !== "constructor" && typeof fn === "function") {
        Object.defineProperty(Wrapped.prototype, name, { value: guard(`${Class.name}.${name}`, fn), writable: true, configurable: true });
      }
    }
    Object.defineProperty(Wrapped, "name", { value: Class.name });
    return Wrapped;
  }

  // The audit read client (GET /events on the audit store; MemberSpark
  // service/src/auditstore.js). The store decides who may read what; this
  // only asks, and says no before asking where the ask is malformed.
  async function read({ scope, account, org, actingAccount, product: of, action, since, limit, before } = {}) {
    if (!config.read) throw new TypeError("log.read: pass log.read { key, url | binding } to init to read the audit store.");
    if (!SCOPES.includes(scope)) throw new TypeError(`log.read: scope is ${SCOPES.join(", ")}.`);
    if (scope === "personal" && !account) throw new TypeError("log.read: scope personal needs account.");
    if (scope === "organization" && (!org || !actingAccount)) throw new TypeError("log.read: scope organization needs org and actingAccount.");
    if (scope === "all" && !actingAccount) throw new TypeError("log.read: scope all needs actingAccount.");
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= READ_MAX_LIMIT)) throw new TypeError(`log.read: limit is a whole number from 1 to ${READ_MAX_LIMIT}.`);
    const base = config.read.binding ? "https://audit-store.internal" : config.read.url.replace(/\/+$/, "");
    const url = new URL(base + "/events");
    for (const [name, value] of Object.entries({ scope, account, org, product: of, action, since, limit, before })) {
      if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
    }
    const headers = { authorization: `Bearer ${config.read.key}` };
    if (actingAccount) headers["x-audit-account"] = actingAccount;
    let res;
    try {
      const request = new Request(url, { method: "GET", headers });
      res = config.read.binding ? await config.read.binding.fetch(request) : await fetch(request);
    } catch {
      throw new AuditReadError(0, "the audit store did not answer");
    }
    let body = null;
    try { body = await res.json(); } catch { /* an empty or non-JSON answer */ }
    if (res.status !== 200) throw new AuditReadError(res.status, typeof body?.error === "string" ? body.error : "refused");
    if (!Array.isArray(body?.events)) throw new AuditReadError(res.status, "the answer had no events list");
    return { events: body.events, next: body.next ?? null };
  }

  async function readAll(params, { max = 1000 } = {}) {
    const out = [];
    let before = params?.before;
    do {
      const page = await read({ ...params, before });
      out.push(...page.events);
      before = page.next ?? null;
    } while (before && out.length < max);
    return out.slice(0, max);
  }

  return { error, audit, planted, check, wrap, wrapObject, read, readAll };
}
