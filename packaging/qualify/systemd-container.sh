#!/usr/bin/env bash
# Optional systemd service qualification. Test tooling only.
#
#   packaging/qualify/systemd-container.sh <dist-dir> <arm64|amd64> <evidence-dir>
#
# A privileged Debian 12 container with systemd as PID 1 (systemd.Dockerfile).
# The `node` user installs the release with the documented install (network
# on), then, with the network disconnected: the unit printed by
# `scattafrase.mjs service` is installed, enabled and started by explicit
# operator commands, checked (health, data written under the sandbox, lock),
# stopped with `systemctl stop` (SIGTERM), restarted (persistence) and removed.
set -euo pipefail

DIST="$(cd "${1:?dist dir}" && pwd)"
PLATFORM="${2:?arm64|amd64}"
EVIDENCE="${3:?evidence dir}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$EVIDENCE/systemd-linux-$PLATFORM"
mkdir -p "$OUT"
IMAGE="scattafrase-qualify-systemd:$PLATFORM"
NAME="scattafrase-qualify-systemd-$PLATFORM-$$"
RESULTS="$OUT/results-systemd.env"
: > "$RESULTS"
record() { echo "$1=$2" >> "$RESULTS"; echo "  $1=$2"; }
fail() { record "$1" "FAIL"; echo "FAILED: $1 ($2)" >&2; exit 1; }
cleanup() { docker rm -f "$NAME" > /dev/null 2>&1 || true; }
trap cleanup EXIT

as_root() { docker exec "$NAME" bash -c "$1"; }
as_node() { docker exec -u node -e HOME=/home/node "$NAME" bash -c "$1"; }
health() { as_root "curl -sf http://127.0.0.1:3000/api/health" 2> /dev/null || true; }
wait_ready() {
  for _ in $(seq 1 240); do
    if health | grep -q '"status":"ready"'; then return 0; fi
    sleep 0.5
  done
  return 1
}

docker build --platform "linux/$PLATFORM" -q -t "$IMAGE" -f "$HERE/systemd.Dockerfile" "$HERE" > /dev/null
docker run -d --name "$NAME" --platform "linux/$PLATFORM" --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock -v "$DIST:/dist:ro" "$IMAGE" > /dev/null
for _ in $(seq 1 60); do
  STATE="$(as_root 'systemctl is-system-running' 2> /dev/null || true)"
  case "$STATE" in running | degraded) break ;; esac
  sleep 1
done
record SYSTEMD_VERSION "$(as_root 'systemctl --version | head -1')"
record PLATFORM "linux/$PLATFORM ($(as_root 'uname -m'))"

as_node 'mkdir -p ~/scattafrase && tar -xzf /dist/scattafrase-*.tar.gz -C ~/scattafrase && cd ~/scattafrase/scattafrase-* && ./bootstrap/install.sh' > "$OUT/install.log" 2>&1 || fail INSTALL "install.sh"
record INSTALL PASS
[ "$(as_root 'ls /etc/systemd/system/scattafrase.service 2> /dev/null | wc -l')" = 0 ] && record NOT_INSTALLED_BY_TOOLING PASS || record NOT_INSTALLED_BY_TOOLING FAIL
docker network disconnect bridge "$NAME"

as_node 'cd ~/scattafrase/scattafrase-* && node bootstrap/scripts/scattafrase.mjs service > /tmp/scattafrase.service'
docker cp "$NAME:/tmp/scattafrase.service" "$OUT/scattafrase.service"
grep -Eq 'SECRET|PASSWORD' "$OUT/scattafrase.service" && record UNIT_HAS_NO_SECRETS FAIL || record UNIT_HAS_NO_SECRETS PASS
as_root 'systemd-analyze verify /tmp/scattafrase.service' > "$OUT/verify.log" 2>&1 && record UNIT_VERIFY PASS || record UNIT_VERIFY FAIL

# Operator commands (docs/OPERATIONS.md section 6).
as_root 'install -m 0644 /tmp/scattafrase.service /etc/systemd/system/scattafrase.service && systemctl daemon-reload'
[ "$(as_root 'systemctl is-enabled scattafrase' 2> /dev/null || true)" = disabled ] && record NOT_ENABLED_UNTIL_OPERATOR PASS || record NOT_ENABLED_UNTIL_OPERATOR FAIL
as_root 'systemctl enable scattafrase' > /dev/null 2>&1 && record ENABLE PASS || record ENABLE FAIL
as_root 'systemctl start scattafrase' && wait_ready && record START PASS || { as_root 'journalctl -u scattafrase --no-pager | tail -30' >&2; fail START "not ready"; }
RUNS_AS="$(as_root 'ps -o user= -p $(systemctl show -p MainPID --value scattafrase)' | tr -d ' ')"
[ "$RUNS_AS" = node ] && record RUNS_AS_UNPRIVILEGED "PASS ($RUNS_AS)" || record RUNS_AS_UNPRIVILEGED "FAIL ($RUNS_AS)"
CODE="$(as_root "curl -sf -X POST -H 'content-type: application/json' http://127.0.0.1:3000/api/games" | sed -n 's/.*"code":"\([A-Z0-9]*\)".*/\1/p')"
[ -n "$CODE" ] && record WRITE_UNDER_SANDBOX PASS || record WRITE_UNDER_SANDBOX FAIL
as_node 'cd ~/scattafrase/scattafrase-* && npm run --silent check' > "$OUT/check.log" 2>&1 && record STATUS_CHECK PASS || record STATUS_CHECK FAIL
as_root 'systemctl status scattafrase --no-pager' > "$OUT/status.log" 2>&1 || true
grep -q 'active (running)' "$OUT/status.log" && record STATUS PASS || record STATUS FAIL
as_root 'systemctl stop scattafrase'
STOP_RESULT="$(as_root 'systemctl show -p Result --value scattafrase')"
STOP_STATUS="$(as_root 'systemctl show -p ExecMainStatus --value scattafrase')"
[ "$STOP_RESULT" = success ] && [ "$STOP_STATUS" = 0 ] && record SIGTERM_STOP "PASS (Result=$STOP_RESULT, status $STOP_STATUS)" || record SIGTERM_STOP "FAIL (Result=$STOP_RESULT, status $STOP_STATUS)"
[ "$(as_root 'ls -a /home/node/.local/share/scattafrase' | grep -c '^.server.lock$' || true)" = 0 ] && record LOCK_RELEASED PASS || record LOCK_RELEASED FAIL
[ "$(as_root 'stat -c %s /home/node/.local/share/scattafrase/scattafrase.sqlite-wal 2> /dev/null || echo 0')" = 0 ] && record WAL_CHECKPOINTED PASS || record WAL_CHECKPOINTED FAIL
as_root 'systemctl start scattafrase' && wait_ready || fail RESTART "not ready"
[ "$(as_root "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/lobby/$CODE")" = 200 ] && record PERSISTENCE_AFTER_RESTART PASS || record PERSISTENCE_AFTER_RESTART FAIL
as_root 'journalctl -u scattafrase --no-pager' > "$OUT/journal.log" 2>&1 || true
grep -q 'server ready' "$OUT/journal.log" && record JOURNAL_LOGS PASS || record JOURNAL_LOGS FAIL
as_root 'systemctl disable --now scattafrase && rm /etc/systemd/system/scattafrase.service && systemctl daemon-reload' > /dev/null 2>&1 && record REMOVE PASS || record REMOVE FAIL
[ "$(as_root 'systemctl is-active scattafrase' 2> /dev/null || true)" != active ] && record REMOVED_NOT_RUNNING PASS || record REMOVED_NOT_RUNNING FAIL
as_node 'cd ~/scattafrase/scattafrase-* && PORT=3001 timeout 20 ./bootstrap/start.sh > /tmp/fg.log 2>&1 & sleep 8; curl -sf http://127.0.0.1:3001/api/health > /dev/null' && record FOREGROUND_STILL_SUPPORTED PASS || record FOREGROUND_STILL_SUPPORTED FAIL
grep -q '=FAIL' "$RESULTS" && exit 1
record SYSTEMD_QUALIFICATION PASS
