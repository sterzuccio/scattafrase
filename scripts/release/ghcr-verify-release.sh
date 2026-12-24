#!/usr/bin/env bash
# Used by .github/workflows/ghcr-publish.yml. Checks that release v${VERSION} is PUBLISHED (not a draft), that its tag is
# the annotated tag of a commit on main, downloads the two Docker image archives, SHA256SUMS and the SBOM into
# ${RUNNER_TEMP}/dl, and verifies them against SHA256SUMS (and the pinned digests when present) and against the
# provenance attestations made by release.yml for that commit (the archives and the SBOM). Writes revision= and prerelease= to $GITHUB_OUTPUT.
set -euo pipefail
: "${VERSION:?}" "${GITHUB_REPOSITORY:?}" "${RUNNER_TEMP:?}"
tag="v${VERSION}"
read -r draft prerelease < <(gh api "repos/${GITHUB_REPOSITORY}/releases/tags/${tag}" --jq '"\(.draft) \(.prerelease)"')
[ "${draft}" = false ] || { echo "::error::${tag} is not a published release."; exit 1; }
if [[ "${VERSION}" == *-rc.* ]]; then [ "${prerelease}" = true ] || { echo "::error::${tag} is a release candidate but not marked as a pre-release."; exit 1; }; fi
read -r type object < <(gh api "repos/${GITHUB_REPOSITORY}/git/ref/tags/${tag}" --jq '"\(.object.type) \(.object.sha)"')
[ "${type}" = tag ] || { echo "::error::${tag} is not an annotated tag."; exit 1; }
read -r ctype revision < <(gh api "repos/${GITHUB_REPOSITORY}/git/tags/${object}" --jq '"\(.object.type) \(.object.sha)"')
[ "${ctype}" = commit ] && [[ "${revision}" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::${tag} does not point to a commit."; exit 1; }
status=$(gh api "repos/${GITHUB_REPOSITORY}/compare/${revision}...main" --jq .status)
[ "${status}" = ahead ] || [ "${status}" = identical ] || { echo "::error::${revision} is not on main (${status})."; exit 1; }
dl="${RUNNER_TEMP}/dl"; rm -rf "${dl}"; mkdir -p "${dl}"
files=(SHA256SUMS "scattafrase-${VERSION}.cdx.json" "scattafrase-${VERSION}-docker-amd64.tar.gz" "scattafrase-${VERSION}-docker-arm64.tar.gz")
patterns=(); for f in "${files[@]}"; do patterns+=(--pattern "$f"); done
gh release download "${tag}" --repo "${GITHUB_REPOSITORY}" --dir "${dl}" "${patterns[@]}"
for f in "${files[@]}"; do [ -f "${dl}/${f}" ] || { echo "::error::${f} is not attached to ${tag}."; exit 1; }; done
pinned=$(node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(p.pins?.[process.argv[2]]?.assets?"yes":"no")' scripts/release/qualify-pins.json "${VERSION}")
node scripts/release/qualify-standalone.mjs verify --dir "${dl}" --version "${VERSION}" \
  --file "scattafrase-${VERSION}-docker-amd64.tar.gz" --file "scattafrase-${VERSION}-docker-arm64.tar.gz" \
  --allow-unpinned "$([ "${pinned}" = yes ] && echo false || echo true)" >&2
(cd "${dl}" && grep -E "  scattafrase-${VERSION//./\\.}\.cdx\.json$" SHA256SUMS | sha256sum --check --strict >&2)
# release.yml attests the scattafrase-* files (SHA256SUMS is checked against them above, not attested itself).
for f in "${files[@]:1}"; do
  gh attestation verify "${dl}/${f}" --repo "${GITHUB_REPOSITORY}" \
    --signer-workflow "${GITHUB_REPOSITORY}/.github/workflows/release.yml" --source-ref refs/heads/main --source-digest "${revision}" > /dev/null
  echo "attestation ok: ${f}" >&2
done
{ echo "revision=${revision}"; echo "prerelease=${prerelease}"; } >> "${GITHUB_OUTPUT:-/dev/null}"
echo "release ${tag}: published, prerelease=${prerelease}, commit ${revision}, pinned=${pinned}" >&2
