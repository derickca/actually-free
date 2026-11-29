# agents/

AI keys and the agent directions page, for an app on `signin-memberspark` (Spec 2, "agents/"). Copy it beside `signin-memberspark/`, which loads it; the pin tool pins the two together.

```js
import { createMemberSparkKit } from "./signin-memberspark/memberspark.js";
import { createAgents, assertDirectionsStateLimits } from "./agents/agents.js";

const kit = createMemberSparkKit({ clientId, clientSecret, redirectUri, issuer });
const agents = createAgents(kit);
```

## The key check

`agents.aiKey(request, route)` reads `Authorization: Bearer msk_…`. `route.access` is `read` or `write`; an unmarked route counts as write. It answers `{ sub, keyId, keyName, access }`, or a `Response` with the body `{ error, reason }`:

| Status | `error` | When |
|---|---|---|
| 401 | `invalid` | a bad key: a broken shape or checksum (refused with no call), or one the centre refuses for this product |
| 429, `Retry-After: 60` | `rate_limited` | 20 keys the centre refused from one source (`cf-connecting-ip`) inside 60 seconds |
| 503, `Retry-After: 60` | `unavailable` | MemberSpark could not be checked; never a 401 |

A key whose string names another product goes to the centre's check, which decides whether its list covers this product.

The kit remembers answers: a write key's for 60 seconds, a read key's for 5 minutes, a refusal for 60 seconds. That memory and the unknown-key count are per isolate: each `createAgents` call, and so each running Worker isolate, holds its own.

## The Ops key question

`agents.adminKeyCheck(key)` asks the centre whether a key presented at the app's own Ops surface carries admin standing for this app (MemberSpark #1315; `operator-doors.md`, "The Ops question"). It posts `POST /ai-keys/check` with `{ key, question: "admin" }` on the app's own client credential, with no assertion, and is judged live every time. It answers `{ admin: true, sub, keyId, keyName }` or `{ admin: false }`, and throws an error with `status: 503` and `retryAfter: 60` when MemberSpark cannot be asked. The app's Ops surface keeps its own standing shape around the answer, its ordinary 404 to anyone without the standing.

## The directions page

`agents.directions(lines, buildStamp)` serves the plain-text page: the build stamp, the app's own `lines`, the three answers, the check floor, the no-public-access ruling, the kit's own limits, and a line saying in numbers that the count and the memory are per isolate.

The app's own lines state every limit its own code can refuse a call with, in numbers (R7). It pins that with a test:

```js
assertDirectionsStateLimits(MY_LINES, [
  { name: "notes a day", says: ["30", "a day"] },
]);
```

A limit is stated when one line holds every phrase in `says` (case does not matter). Each limit needs a phrase with a number in it. `directionsLimitGaps(lines, limits)` answers the names of the limits not stated, for a test that wants to report them itself.

The sign-in kit keeps `ms.aiKey` and `ms.directions` under their own names, calling this kit, until `v2.0.0`.
