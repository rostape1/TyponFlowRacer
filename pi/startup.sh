#!/bin/bash
# Runs on boot via systemd (ais-tracker.service).
# Pulls latest code, then starts the boat server.

set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)"   # repo root

cd "$DIR"

# Same default as start_boat.sh, so the two can't disagree about the port.
PORT=${PORT:-8080}
export PORT

# Everything this script prints also lands in a file the boat server can serve
# at /api/health. The Pi's SSH password was lost, so journalctl became
# unreachable and "why did the logger die?" was unanswerable — a boot log that
# survives over HTTP is the only diagnostic left. Truncated each boot.
BOOT_LOG="$DIR/logs/startup.log"
mkdir -p "$DIR/logs"
exec > >(tee "$BOOT_LOG") 2>&1

echo "[startup] $(date -u +%Y-%m-%dT%H:%M:%SZ) booting"

echo "[startup] Pulling latest code..."
if timeout 60 git fetch origin +boat-mode:refs/remotes/origin/boat-mode 2>&1 && git reset --hard origin/boat-mode 2>&1; then
    PULLED=1
else
    echo "[startup] git update failed (offline?), starting on current code; will pull when online"
    PULLED=0
fi

# --- Late pull ---------------------------------------------------------------
# The Pi boots before its Wi-Fi has joined Peter's phone hotspot, so the pull
# above nearly always fails ("Could not resolve host"), and the Pi ran 23 Sept
# code on 6 Dec. Waiting for the network here would delay the instruments on
# every boot, and at sea the hotspot may have no internet at all. So the server
# starts on the code it has, and this job watches for the network. If the pull
# brings new code, it restarts the service so that code runs. (P47)
#
# $$ is this script's PID, which `exec` below hands to start_boat.sh: the
# service's main process. SIGKILL counts as a failure, so Restart=on-failure
# starts the service again (SIGTERM would not: start_boat.sh traps it and exits
# 0). systemd then stops the rest of the group, this job included. The restarted
# boot pulls nothing new, so it cannot loop.
pull_when_online() {
    local deadline=$((SECONDS + 900)) before
    while [ "$SECONDS" -lt "$deadline" ]; do
        sleep 10
        getent hosts github.com >/dev/null 2>&1 || continue
        timeout 60 git fetch origin +boat-mode:refs/remotes/origin/boat-mode 2>&1 || continue
        before=$(git rev-parse HEAD)
        if [ "$(git rev-parse origin/boat-mode)" = "$before" ]; then
            echo "[startup] online after ${SECONDS}s; code already current (${before:0:7})"
            return 0
        fi
        git reset --hard origin/boat-mode 2>&1 || return 1
        echo "[startup] online after ${SECONDS}s; pulled ${before:0:7} -> $(git rev-parse --short HEAD), restarting the service"
        kill -9 $$
        return 0
    done
    echo "[startup] no network after 15 min; staying on $(git rev-parse --short HEAD)"
}
if [ "$PULLED" = 0 ]; then
    pull_when_online &
fi

# --- SSH key install -------------------------------------------------------
# This script runs as the same user that owns ~/.ssh, so it can restore key
# access without a password or a keyboard. Idempotent: only appends a key that
# is not already present, and never rewrites an existing authorized_keys
# wholesale. sshd refuses to use the file at all if the modes are loose, so set
# them explicitly.
install_ssh_keys() {
    local src="$DIR/pi/authorized_keys.pub"
    [ -f "$src" ] || return 0
    local ak="$HOME/.ssh/authorized_keys"
    mkdir -p "$HOME/.ssh"
    chmod 700 "$HOME/.ssh"
    touch "$ak"
    chmod 600 "$ak"
    local added=0
    while IFS= read -r key; do
        # Skip blanks and comments.
        case "$key" in ''|\#*) continue ;; esac
        if ! grep -qxF "$key" "$ak" 2>/dev/null; then
            printf '%s\n' "$key" >> "$ak"
            added=$((added + 1))
        fi
    done < "$src"
    echo "[startup] ssh keys: $added added, $(grep -c . "$ak" 2>/dev/null || echo 0) total"
}
install_ssh_keys || echo "[startup] ssh key install failed (non-fatal)"

# --- NMEA logger, supervised ----------------------------------------------
# Previously this was fired once into the background and forgotten: if it died
# for any reason, nothing noticed and nothing restarted it, so the voyage
# recording simply stopped with no indication anywhere. That happened on
# 2026-09-13. Now it is respawned, with a short backoff so a persistently
# broken logger cannot spin.
#
# The initial sleep matters: start_boat.sh sweeps stale "nmea_capture.py"
# processes as its first act, and the python PID inside this supervisor is not
# the PID in KEEP_PIDS, so launching immediately would let that sweep kill the
# process we just started.
supervise_logger() {
    sleep 5
    local fails=0
    while true; do
        echo "[startup] starting NMEA logger (attempt $((fails + 1)))"
        python3 "$DIR/nmea_capture.py" \
            --ws-url "ws://localhost:$PORT/nmea" --web-port 8081
        local rc=$?
        fails=$((fails + 1))
        echo "[startup] NMEA logger exited rc=$rc — restarting in 10s"
        sleep 10
    done
}
supervise_logger &
KEEP_PIDS=$!
export KEEP_PIDS

echo "[startup] Starting boat server..."
exec "$DIR/start_boat.sh"
