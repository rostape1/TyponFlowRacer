#!/usr/bin/env bash
# Publish: make the live site what origin/main is now. Run it only when the owner has said go (P47).
# Pushes to main publish nothing; GitHub Pages is built from the `live` branch, and this moves `live` up to
# main (fast-forward only: it refuses if `live` has commits main lacks) and starts one deploy.
# It waits first for any deploy or AR build still running, so a boat-model or race-file push's AR dioramas
# are on main before they are published.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tools/wait_for_deploys.sh
git fetch -q origin +refs/heads/main:refs/remotes/origin/main +refs/heads/live:refs/remotes/origin/live   # explicit: a single-branch clone would not track live
if [ "$(git rev-parse origin/main)" = "$(git rev-parse origin/live)" ]; then
    echo "live is already at main ($(git rev-parse --short origin/main)); starting a deploy anyway"
else
    git push origin origin/main:refs/heads/live
fi
gh workflow run deploy.yml --ref main
echo "publishing $(git rev-parse --short origin/main); follow it with: gh run list -w deploy.yml -L 1"
