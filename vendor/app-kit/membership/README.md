# membership/

Spec 9's membership calls for a MemberSpark family app: `orgs`, `members`, `invitations`, `joinRequests`, `groups`, `roleNames`, `moves` and the change feed (`changes`). Moved out of `signin-memberspark/` in app-kit v1.1.0 (Spec 2, "membership/"), unchanged in behaviour.

```js
import { createMemberSparkKit } from "./signin-memberspark/memberspark.js";
import { createMembership } from "./membership/membership.js";

const kit = createMemberSparkKit({ clientId, clientSecret, redirectUri, issuer });
const { groups, orgs, members } = createMembership(kit);
```

- **What it reads.** Only the sign-in kit's one internal seam, `kit._centre`: `apiJson` and `apiFetch` (the product's own client credential), the kit's config, and the group-check cache with `dropChecks`. A kit without the seam is refused by name. `kit._centre` is not an app's to call.
- **One check cache.** `groups.check` holds an answer up to 5 minutes (record 0003) in the sign-in kit's cache, so the kit's `events()` road drops it the moment a group notice arrives, whichever `createMembership` filled it. Other reads are held 5 minutes per `createMembership` call and refreshed from the change feed.
- **Who enforces what.** The centre enforces who may write (Spec 9 rule 1). A write carries the acting person's fresh ID token; the centre's failure word rides the thrown error as `code`.
- **Compatibility.** The sign-in kit still exposes the same names, by calling `createMembership` internally, until v2.0.0. A product copying `signin-memberspark/` must copy `membership/` beside it.

The call-by-call reference and the failure words are in [../signin-memberspark/README.md](../signin-memberspark/README.md) ("Wiring" and "The completeness proof").

## Tests

- `test/membership.test.mjs`: the seam, the names, and the one check cache.
- `test/groups-held-check-1760.test.mjs`: the group checks against a stub.
- `test/real-centre-1761.test.mjs` and `test/moves-1779.test.mjs`: Spec 1's membership and group walk, and the moves walk, against the real centre. They reach into MemberSpark's `service/`, so they run in `npm run proof`, not `npm test`.
