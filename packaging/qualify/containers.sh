#!/usr/bin/env bash
# Linux container qualification. Test
# tooling only: Docker is never a distribution format of Caccia alla Frase.
#
#   packaging/qualify/containers.sh <dist-dir> <arm64|amd64> <evidence-dir>
#
# A clean node:24-bookworm container per architecture, as the unprivileged
# `node` user: documented install from the release archive with the network
# (npm ci), then every runtime check with the network disconnected. systemd is
# added to the container only to run `systemd-analyze verify` on the optional
# unit. Results and logs (never node_modules or the data) go to the evidence
# directory.
set -euo pipefail

DIST="$(cd "${1:?dist dir}" && pwd)"
PLATFORM="${2:?arm64|amd64}"
EVIDENCE="${3:?evidence dir}"
mkdir -p "$EVIDENCE"
EVIDENCE="$(cd "$EVIDENCE" && pwd)"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMAGE="${QUALIFY_IMAGE:-node:24-bookworm}"
NAME="spinphrase-qualify-$PLATFORM-$$"
OUT="$EVIDENCE/linux-$PLATFORM"
mkdir -p "$OUT"

cleanup() { docker rm -f "$NAME" > /dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$NAME" --platform "linux/$PLATFORM" -v "$DIST:/dist:ro" -v "$HERE:/qualify:ro" "$IMAGE" sleep infinity > /dev/null
{
  echo "IMAGE=$IMAGE"
  echo "IMAGE_DIGEST=$(docker image inspect "$IMAGE" --format '{{index .RepoDigests 0}}' 2> /dev/null || echo unknown)"
  echo "PLATFORM=linux/$PLATFORM"
  docker exec "$NAME" sh -c '. /etc/os-release && echo "DISTRO=$PRETTY_NAME"'
} > "$OUT/container.env"

docker exec "$NAME" bash -c 'apt-get update -qq && apt-get install -y -qq --no-install-recommends systemd > /dev/null' > "$OUT/apt.log" 2>&1
set +e
docker exec -u node "$NAME" bash /qualify/qualify.sh install /dist /home/node/qual > "$OUT/phase-install.log" 2>&1
INSTALL=$?
RUNTIME=1
if [ "$INSTALL" = 0 ]; then
  docker network disconnect bridge "$NAME"
  docker exec -u node -e QUALIFY_EXPECT_OFFLINE=1 "$NAME" bash /qualify/qualify.sh runtime /dist /home/node/qual > "$OUT/phase-runtime.log" 2>&1
  RUNTIME=$?
fi
set -e
docker exec "$NAME" bash -c 'cd /home/node/qual && tar -cf - --exclude=./spinphrase *.log *.env *.service 2> /dev/null' | tar -xf - -C "$OUT" || true
cat "$OUT/results.env" 2> /dev/null || true
FAILED=0
if [ ! -s "$OUT/results.env" ] || grep -q '=FAIL' "$OUT/results.env"; then FAILED=1; fi
echo "CONTAINER_QUALIFICATION_$PLATFORM: install=$INSTALL runtime=$RUNTIME failed_checks=$FAILED"
[ "$INSTALL" = 0 ] && [ "$RUNTIME" = 0 ] && [ "$FAILED" = 0 ]
