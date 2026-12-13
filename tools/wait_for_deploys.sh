#!/usr/bin/env bash
# Run before every publish (tools/publish.sh runs it) and before pushing to main (P47). Waits until no Pages deploy (deploy.yml) and no AR build
# (ar.yml, which commits new dioramas to main) is queued or running, then settles a minute
# more, because Pages keeps the last deployment "in progress" for a while after its run has ended.
# Exit 0: clear to push. Exit 1: still busy after 20 min; look at the runs instead of pushing anyway.
set -euo pipefail
busy() {
    local n=0 w
    for w in deploy.yml ar.yml; do
        n=$((n + $(gh run list --workflow "$w" --limit 5 --json status --jq '[.[] | select(.status != "completed")] | length')))
    done
    echo "$n"
}
for _ in $(seq 1 60); do
    n=$(busy)
    if [ "$n" = 0 ]; then
        sleep 60                                  # Pages' own lag after the last run (P47)
        [ "$(busy)" = 0 ] && { echo "clear: no deploy or AR build running"; exit 0; }
        continue
    fi
    echo "$n deploy/AR run(s) still queued or running; waiting"
    sleep 20
done
echo "still busy after 20 min: check 'gh run list' before pushing" >&2
exit 1
