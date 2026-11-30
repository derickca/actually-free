// app-kit services: the adoption smoke (#76). After every deploy an app
// runs one non-writing call per kit road it uses against its own live
// copy, and a red smoke fails the deploy. A road whose secret is missing
// answers 5xx here instead of on a person's first request.
//
//   const out = await smoke({ base: "https://app.example.test", roads: { signin: true, feedback: "/feedback" } });
//   if (!out.ok) process.exit(1);
//
// feedback: posts the app's own form road with the honeypot filled. The
// feedback service answers a filled honeypot as sent and stores nothing,
// so the call proves the road, the kit's init and the service's reach.
// signin: complete.js is served as a script and sign-in redirects.
// checks (#131): the app's own key checks, run where its keys are, such
// as kit.feedback.check (derickca/feedback#283) and kit.mail.check
// (derickca/mail-service#178). Each answers { ok, status?, error? }.

const SMOKE_NOTE = "app-kit adoption smoke: the honeypot is filled, so nothing is stored.";

async function call(fetch, url, init) {
  try {
    const res = await fetch(url, { redirect: "manual", ...init });
    return { res };
  } catch (err) {
    return { said: String(err?.message ?? err) };
  }
}

function result(road, { res, said }, pass) {
  if (!res) return { road, ok: false, said };
  const verdict = pass(res);
  return { road, ok: verdict === true, status: res.status, ...(verdict === true ? {} : { said: verdict }) };
}

export async function smoke({ base, roads = {}, checks = {}, fetch = globalThis.fetch } = {}) {
  let origin;
  try { origin = new URL(base).origin; } catch { origin = null; }
  if (!origin || !/^https?:/.test(origin)) throw new TypeError("services.smoke: base is the app's live origin, like https://app.example.test.");
  if (!roads || typeof roads !== "object" || !checks || typeof checks !== "object" || !Object.keys(roads).length && !Object.keys(checks).length) {
    throw new TypeError("services.smoke: roads names at least one kit road (signin, feedback), or checks at least one key check.");
  }
  for (const [name, fn] of Object.entries(checks)) {
    if (typeof fn !== "function") throw new TypeError(`services.smoke: checks.${name} is a function, like () => kit.mail.check().`);
  }
  if (roads.feedback !== undefined && !(typeof roads.feedback === "string" && roads.feedback.startsWith("/"))) {
    throw new TypeError("services.smoke: roads.feedback is the app's own feedback road, like /feedback.");
  }
  const results = [];
  if (roads.signin) {
    results.push(result("signin complete.js", await call(fetch, `${origin}/auth/memberspark/complete.js`, { method: "GET" }), (res) =>
      res.status !== 200 ? `answered ${res.status}, not 200`
        : /javascript/i.test(res.headers.get("content-type") ?? "") ? true : "is not served as a script"));
    results.push(result("signin sign-in", await call(fetch, `${origin}/auth/memberspark/sign-in`, { method: "GET" }), (res) =>
      res.status !== 302 ? `answered ${res.status}, not 302`
        : res.headers.get("location") ? true : "redirects nowhere"));
  }
  if (roads.feedback) {
    const body = new URLSearchParams({ type: "suggestion", note: SMOKE_NOTE, website: "app-kit-smoke", openedAt: "0" });
    results.push(result("feedback", await call(fetch, `${origin}${roads.feedback}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: body.toString(),
    }), (res) => (res.status >= 200 && res.status < 400 ? true : `answered ${res.status}`)));
  }
  for (const [road, fn] of Object.entries(checks)) {
    let out;
    try {
      out = await fn();
    } catch (err) {
      results.push({ road, ok: false, said: String(err?.message ?? err) });
      continue;
    }
    const ok = out?.ok === true;
    results.push({ road, ok, ...(out?.status !== undefined ? { status: out.status } : {}), ...(ok ? {} : { said: out?.error ?? "not accepted" }) });
  }
  return { ok: results.every((r) => r.ok), results };
}
