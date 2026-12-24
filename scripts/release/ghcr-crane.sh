#!/usr/bin/env bash
# Used by .github/workflows/ghcr-publish.yml: installs crane (go-containerregistry) into ${RUNNER_TEMP}/bin from its
# GitHub release, checked against the pinned SHA-256 (CRANE_VERSION, CRANE_SHA256_AMD64 in the workflow). x86_64 only.
set -euo pipefail
: "${CRANE_VERSION:?}" "${CRANE_SHA256_AMD64:?}" "${RUNNER_TEMP:?}"
[ "$(uname -sm)" = "Linux x86_64" ] || { echo "::error::crane is pinned for Linux x86_64 only."; exit 1; }
[ -x "${RUNNER_TEMP}/bin/crane" ] && exit 0
archive="${RUNNER_TEMP}/crane.tar.gz"
curl -fsSL --retry 3 -o "${archive}" "https://github.com/google/go-containerregistry/releases/download/${CRANE_VERSION}/go-containerregistry_Linux_x86_64.tar.gz"
echo "${CRANE_SHA256_AMD64}  ${archive}" | sha256sum --check --strict
mkdir -p "${RUNNER_TEMP}/bin" && tar -xzf "${archive}" -C "${RUNNER_TEMP}/bin" crane && rm -f "${archive}"
"${RUNNER_TEMP}/bin/crane" version
