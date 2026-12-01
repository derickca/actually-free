> **Superseded 2026-12-01 (issue #80):** the operator door, its Functions, the app-kit sign-in kit and the run-record door were removed. This site is content-only and has no Functions, sign-in or server-side store. Passages below that describe them are history.

# Admin and Ops — Actually Free

How this app stands under the fleet's Admin and Ops standard. The
standard lives in agents-policy at docs/admin-and-ops-standard.md;
this file is the app's own contract under it.

Actually Free is a generated static directory. It has no backend, no
sign-in, no accounts and no server-side store. The pages a visitor
sees are built by generate.py from the seed files and committed;
publishing uploads the committed tree. Every part of the standard
below is read against that shape.

## Where the control plane lives

The standard lets a control plane live in the product's machinery,
and this product's stands there whole:

- Publishing runs from .github/workflows/deploy-site.yml, on this
  repo's own self-hosted runner on Certifiable99. The PUBLISH_HOLD
  repository variable is the publish switch: auto publishes on the
  push, a whole number of minutes batches, held never publishes on
  its own, and a hand dispatch always publishes at once.
- The checks run inside the product: test_site.py before the push,
  and the catalogue and link workflows on theirs (GitHub-hosted,
  under the written exception in AGENTS.md). No check waits on
  Admin being up, and nothing in the pipeline reads Admin at all.
- Credentials stand as GitHub repository secrets: the Cloudflare
  token and account id that publish the site, and the results
  reporter token named in docs/E2E.md. GitHub's secret list carries
  their standings. No value stands in this repo or in any page.
- The Cloudflare Pages project actually-free holds the domain and
  its settings in the provider's dashboard.

## The work surfaces

Catalogue curation is the product's work. Suggestions arrive through
the Feedback service's road, as docs/LOGGING.md records. The records
the work is done on are the seed files and the generated tree, and
the work is done through this repo's issues and pull requests. That
is the product's machinery, and it is where the standard lets the
work stand.

## Backup standing

There is no server-side store to back up. The site's whole content
is the committed tree of this repo, so the repo is the record: a
lost or damaged site is republished from it by the deploy workflow,
and republishing is the restore. No backup points stand for a store
that does not exist.

## What the product never holds

- No persons. The product has no accounts and keeps no person
  records, so the standard's person acts (suspend, lift, erase,
  merge, note, email change) do not arise here; they bind a product
  that has persons.
- The operator door (issue #55) stands at /operator/door, on the
  fleet operator contract, answered since issue #63 by app-kit's
  ops/ kit (vendor/app-kit/ops/); the five per-product questions
  are the centre's, asked as itself, and explain_finding an
  owner's session's, as the kit's admission table holds. Admin
  directs no acts at this product —
  every act is refused, none being named for it — and asks it the
  questions a door answers from the product's own store:
  explain_finding and the five per-product questions (errors,
  audit, backups, test_standing, adoption), each written to the
  product's own audit log before it answers. Its test standings
  also travel by the results intake (docs/E2E.md), and the
  reporter seats the same finishes in the product's own store
  beside those sends, through the run-record door; its view
  counts travel by MemberSpark's counter, a centre road, not a
  door.
- No operator standing of its own. The product grants no standing
  inside itself: no enrolments, no per-app operator lists, no
  allowlists. The fleet's operator roles are defined in Admin, and
  nothing here mirrors them.
- The operator door's own records only, in the product's own
  store (issue #55). The sign-in audit entries the removed Ops
  door wrote (issue #50) stand there as records; nothing writes
  them now. docs/LOGGING.md carries that standing.

## No Ops surface (issue #70)

The owner ruled (agents-policy DECISIONS, "no Ops page on
content-only sites", option A) that a content-only site carries no
Ops page. Actually Free's Ops page at /ops, its data read and
sign-out, and its staff sign-in through MemberSpark (every
/auth/memberspark/ road) were removed with that ruling, together
with the vendored signin-memberspark kit and what only it loaded
(membership, agents). /ops and every removed road answer the site's
ordinary 404 page from the static tree: _routes.json sends only
/operator/* to Functions, and `python3 test_ops_removed.py` fails
if any of it returns. signin-shared stays in vendor/app-kit/ as the
home of app-kit's pin checker.

The machine operator door above is the product's one Functions
surface, so Admin still reads the product's health. The door's
settings are OPERATOR_DOOR_SECRET and AF_RUN_RECORD_KEY
(docs/secrets-inventory.md); the deploy smoke checks the door
answers its credential refusal (docs/E2E.md).

## If the shape changes

If this product grows accounts, a backend or acts of its own, the
standing ends. An Ops surface and a door contract naming the
product's own acts are then owed in the same act as the feature
that needs them, under the owner's ruling for sites that are no
longer content-only, and the two logs come first (docs/LOGGING.md).
This file is rewritten then to name the roads.
