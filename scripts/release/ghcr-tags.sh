#!/usr/bin/env bash
# Used by .github/workflows/ghcr-publish.yml: fails if the package has any tag other than an exact version
# (X.Y.Z or X.Y.Z-rc.N), the rc channel, or the sha256-<digest> tags that hold attestations (OCI referrers fallback).
# In particular there must be no latest, stable or partial version (2, 2.3, 2.3.0 for a release candidate...).
set -euo pipefail
crane="$1"; : "${IMAGE:?}"
tags=$("${crane}" ls "${IMAGE}")
while IFS= read -r t; do echo "tag: ${t}"; done <<< "${tags}"
bad=$(echo "${tags}" | grep -Ev '^([0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?|rc|sha256-[0-9a-f]{64}(\.(att|sig|sbom))?)$' || true)
[ -z "${bad}" ] || { echo "::error::Unexpected tags: ${bad//$'\n'/ }"; exit 1; }
# A stable X.Y.Z tag is allowed only when the release X.Y.Z exists; for 2.3.0-rc.1 there must be no 2.3.0.
for t in $(echo "${tags}" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' || true); do
  gh api "repos/${GITHUB_REPOSITORY}/releases/tags/v${t}" --jq '.draft' | grep -qx false || { echo "::error::Tag ${t} has no published release."; exit 1; }
done
