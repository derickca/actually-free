#!/usr/bin/env bash
# scenario-review-dispatch.sh — the twice-daily clock for
# Actually Free's Scenario Review (#62).
#
# Decided fleet-wide 2026-10-23: scheduled production jobs
# run as GitHub Actions workflows, and the clock is a timer
# on a machine that stays up — GitHub's own timed jobs have
# proven unreliable (this workflow's rounds fired 5-10 hours
# late or not at all, #62), so the workflow carries no
# schedule trigger. The Windows task on Certifiable99 fires
# this script twice a day (23:10 and 11:10
# America/Dawson_Creek — 06:10 and 18:10 UTC, the slots the
# GitHub cron used to name) and the script dispatches one
# round each time. The shape mirrors MemberSpark's
# standards-review-dispatch.sh (#858), whose clock this one
# is copied from.
#
# The discipline:
#   1. One dispatch at a time (a lock file).
#   2. Find a working GitHub identity: the WSL's own gh
#      login. If it does not answer, fail loudly and
#      dispatch nothing — a clock that cannot check must
#      never guess.
#   3. Check the repo's runner is online.
#   4. Check no Scenario Review run is already queued or
#      in progress — rounds never stack.
#   5. Only then dispatch once, and exit.
# Never push anything from this script.
set -euo pipefail

REPO="derickca/actually-free"
WORKFLOW="scenario-review.yml"
RUNNER_NAME="certifiable99-af"

log() { echo "[scenario-review-dispatch] $*"; }

exec 9>/tmp/actually-free-scenario-review-dispatch.lock
if ! flock -n 9; then
  log "another dispatch run is still active; this run does nothing."
  exit 0
fi

GH="/home/derickc/.local/bin/gh"
if ! "$GH" api user --jq .login >/dev/null 2>&1; then
  log "ERROR: the WSL's gh is not logged in; nothing dispatched."
  exit 1
fi
gh() { "$GH" "$@"; }

runner_json="$(gh api "repos/$REPO/actions/runners")"
runner_state="$(printf '%s' "$runner_json" | RUNNER_NAME="$RUNNER_NAME" python3 -c '
import json, os, sys
name = os.environ["RUNNER_NAME"]
for r in json.load(sys.stdin).get("runners", []):
    if r.get("name") == name:
        print(r.get("status", ""))
        break
')"
if [ "$runner_state" != "online" ]; then
  log "ERROR: runner $RUNNER_NAME is not online (state: '${runner_state:-not found}'); the round would queue for nobody. Nothing dispatched."
  exit 1
fi
log "runner $RUNNER_NAME is online."

count_for_status() {
  gh run list -R "$REPO" --workflow "$WORKFLOW" --status "$1" --limit 5 --json databaseId \
    | python3 -c 'import json,sys; print(len(json.load(sys.stdin)))'
}
queued="$(count_for_status queued)"
in_progress="$(count_for_status in_progress)"
if [ "$queued" -gt 0 ] || [ "$in_progress" -gt 0 ]; then
  log "a Scenario Review run is already queued ($queued) or in progress ($in_progress); this round is spoken for. Nothing dispatched."
  exit 0
fi

gh workflow run "$WORKFLOW" --ref main -R "$REPO"
log "dispatched $WORKFLOW on main; the run's record is in GitHub."
