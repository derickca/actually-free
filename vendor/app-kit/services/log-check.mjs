// The deploy-time check of central logging (app-kit #151; agents-policy
// central-logging spec). An app runs it in its deploy, before it ships:
//
//   node vendor/app-kit/services/log-check.mjs --product <name> \
//     --logging logging.json --wrangler wrangler.toml [--source worker/index.js ...]
//
// It proves four things and exits 1 listing every one that fails (2 for a
// bad command line): logging.json is well-formed; the wrangler config binds
// the product's own queue `audit-<product>` as a producer; a daily cron line
// stands (fixed minute and hour, every day), the line the product's
// scheduled handler answers with log.planted(); and, where --source files
// are named, one of them calls log.planted(). It reads files and prints; it
// changes nothing and calls no service.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { checkLogging } from "./log.js";

const DAILY = /^\s*\d{1,2}\s+\d{1,2}\s+\*\s+\*\s+\*\s*$/;

function tomlSections(text) {
  const sections = [];
  let current = { header: "", body: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    const h = /^\[\[?([^\]]+)\]\]?$/.exec(line);
    if (h) {
      current = { header: (line.startsWith("[[") ? "[[" : "[") + h[1].trim(), body: [] };
      sections.push(current);
    } else if (line) current.body.push(line);
  }
  return sections;
}

function jsoncParse(text) {
  const stripped = text
    .replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str ?? "")
    .replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(stripped);
}

function facts(wrangler, format) {
  if (format === "toml") {
    const crons = [];
    const queues = [];
    for (const s of tomlSections(wrangler)) {
      if (s.header === "[triggers") {
        const m = /crons\s*=\s*\[([^\]]*)\]/.exec(s.body.join(" "));
        if (m) for (const c of m[1].matchAll(/["']([^"']*)["']/g)) crons.push(c[1]);
      }
      if (s.header === "[[queues.producers") {
        const q = s.body.map((l) => /^queue\s*=\s*["']([^"']+)["']/.exec(l)).find(Boolean);
        if (q) queues.push(q[1]);
      }
    }
    return { crons, queues };
  }
  const cfg = jsoncParse(wrangler);
  return { crons: cfg.triggers?.crons ?? [], queues: (cfg.queues?.producers ?? []).map((p) => p.queue) };
}

export function checkDeploy({ product, logging, wrangler, format = "toml", sources }) {
  const problems = [];
  let parsed = null;
  try { parsed = JSON.parse(logging); } catch { problems.push("logging.json is not valid JSON."); }
  if (parsed) {
    try {
      checkLogging(parsed);
      const dup = parsed.signatures.find((s, i) => parsed.signatures.indexOf(s) !== i);
      if (dup !== undefined) problems.push(`logging.json names the signature "${dup}" twice.`);
    } catch (err) {
      problems.push("logging.json: " + err.message.replace(/^services\.init: log\.logging\./, "").replace(/ \(logging\.json\)\.$/, "."));
    }
  }
  let found = { crons: [], queues: [] };
  try { found = facts(wrangler, format); } catch { problems.push(`the wrangler config does not parse as ${format}.`); }
  if (!found.queues.includes(`audit-${product}`)) {
    problems.push(`the wrangler config has no queue producer for audit-${product} ([[queues.producers]] queue = "audit-${product}").`);
  }
  if (!found.crons.some((c) => DAILY.test(c))) {
    problems.push('the wrangler config has no daily cron line (triggers crons, like "17 9 * * *": a fixed minute and hour, every day) for log.planted().');
  }
  if (sources && !sources.some((s) => /\.planted\s*\(/.test(s.text))) {
    problems.push("no --source file calls log.planted(); the daily cron must answer with it.");
  }
  return problems;
}

function main(argv) {
  const args = { source: [] };
  for (let i = 0; i < argv.length; i += 2) {
    const name = /^--(product|logging|wrangler|source)$/.exec(argv[i])?.[1];
    if (!name || argv[i + 1] === undefined) { console.error(`log-check: unknown or unfinished option ${argv[i]}.`); return 2; }
    if (name === "source") args.source.push(argv[i + 1]); else args[name] = argv[i + 1];
  }
  if (!args.product || !args.logging || !args.wrangler) {
    console.error("usage: log-check.mjs --product <name> --logging <logging.json> --wrangler <wrangler.toml|jsonc> [--source <file> ...]");
    return 2;
  }
  let logging, wrangler, sources;
  try {
    logging = readFileSync(args.logging, "utf8");
    wrangler = readFileSync(args.wrangler, "utf8");
    sources = args.source.length ? args.source.map((name) => ({ name, text: readFileSync(name, "utf8") })) : undefined;
  } catch (err) {
    console.error(`log-check: cannot read ${err.path ?? "a file"}.`);
    return 2;
  }
  const format = /\.toml$/i.test(args.wrangler) ? "toml" : "jsonc";
  const problems = checkDeploy({ product: args.product, logging, wrangler, format, sources });
  for (const p of problems) console.error("log-check: " + p);
  if (!problems.length) console.log("log-check: central logging is wired.");
  return problems.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
