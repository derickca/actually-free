// The agent reporter middleware (issue #95): every request
// passes through app-kit's agent reporter, which counts agent
// use of the site at MemberSpark's counter after the response
// is built. It is the one Function this content-only site
// carries — an owner-approved exception to the content-only
// ruling (issue #80), for this reporter alone. With no
// AGENT_COUNTER_KEY set it sends nothing and changes nothing;
// the report never delays or alters the response.
//
// Route groups: every page address on this site is
// extensionless (/, /about, /app/<slug>, /category/<...>), so
// an extensionless path is a page; the machine-readable
// catalogue under /data/ is docs, as the kit's own map has it;
// anything carrying a file extension is an asset and lands in
// other.
import { pagesMiddleware } from "../vendor/app-kit/agent-report/agent-report.js";

export const onRequest = pagesMiddleware({
  routeMap: [
    ["/", "page"],
    [/^\/data\//, "docs"],
    [/^\/[^.]+$/, "page"],
  ],
});
