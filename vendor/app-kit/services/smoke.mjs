// The adoption smoke from a deploy step (#76):
//   node services/smoke.mjs https://app.example.test signin feedback=/feedback feedback-key=example-app mail=example-app
// feedback-key= and mail= (#131) name the app as the service knows it and
// check the key in the step's own env: FEEDBACK_SENDER_KEY, MAIL_APP_KEY.
// Prints each road's result as JSON and exits 1 if any road failed.
import { smoke } from "./smoke.js";
import { feedbackClient } from "./feedback.js";
import { mailClient } from "./mail.js";

const KEYS = { "feedback-key": "FEEDBACK_SENDER_KEY", mail: "MAIL_APP_KEY" };
const seams = { fetch: globalThis.fetch, now: Date.now, nonce: () => crypto.randomUUID() };
const clients = {
  "feedback-key": (name, key) => feedbackClient(name, { key }, seams),
  mail: (name, key) => mailClient(name, { key }, seams),
};
const LABELS = { "feedback-key": "feedback key", mail: "mail" };

const [base, ...names] = process.argv.slice(2);
const roads = {};
const checks = {};
for (const name of names) {
  const [road, value] = name.split("=");
  if (!KEYS[road]) {
    roads[road] = value ?? true;
    continue;
  }
  const key = process.env[KEYS[road]];
  checks[LABELS[road]] = async () => {
    if (!value) return { ok: false, error: `${road}= names the app, like ${road}=example-app` };
    if (!key) return { ok: false, error: `${KEYS[road]} is not set in this step` };
    return clients[road](value, key).check();
  };
}
const out = await smoke({ base, roads, checks });
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
