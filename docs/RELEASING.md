# Releasing

This guide is for maintainers. Releases are manual, protected and separate from continuous integration. Nothing is published automatically.

## Versioning

- Versions follow [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH`.
- Release candidates use `X.Y.Z-rc.N` (`N` starts at 1). They are marked as pre-releases and never become the "Latest" release.
- Accepted input: `X.Y.Z` and `X.Y.Z-rc.N` only. These are rejected: `2.0.0rc1`, a `v` prefix, leading zeros (`02.0.0`, `rc.01`), `rc.0`, build metadata (`+build`) and any other suffix.
- The first public-distribution candidate is `2.0.0-rc.1`, the first stable public release is `2.0.0`, and the next development line is `2.1.0`. Older versions belong to the private history and are not republished.
- Tags are `v<version>` (for example `v2.0.0` or `v2.0.0-rc.1`), annotated, and created only by the release workflow on the approved commit.
- The version has one source, `package.json`. It must match `package-lock.json`, the top entry of `CHANGELOG.md`, the SBOM (`docs/sbom/scattafrase.cdx.json`) and the version the server reports at `/api/health`.
- A change of environment variables, data directory or archive name is a breaking change and needs a new MAJOR version (or a documented migration while the major version is 0 or in a release candidate).

## Which CI jobs run

The `changes` job classifies the changed paths (`scripts/release/ci-changes.mjs`). Pull requests use the merge-base diff (`base...head`, with the GitHub changed-files API as fallback); pushes use the old and new commit. Anything that cannot be determined (first push, force-push, shallow history without merge-base, API failure) or any path that matches no rule runs the full path. The `quick` job (workflow lint, hygiene scan, Markdown link check, metadata and release-tool tests) always runs.

| Changed path class | Jobs started besides `quick` |
| --- | --- |
| Pure community Markdown (CONTRIBUTING, SECURITY, issue and PR templates, maintainer guides not in the release manifest), `dependabot.yml`, screenshots not shipped in the package | none (fast path; the `quick` job still runs the link, hygiene and `i18n` manual-link tests) |
| Any file listed in `packaging/release-manifest.json` `include` that is documentation (README, CHANGELOG, guides in `docs/` and `docs/<lang>/`, shipped screenshots) | `package` |
| `docs/content/**/*.json` and `*.csv` (manifest, registry, statistics, ledgers; read only by `scripts/content`, not shipped), `examples/phrases/**` (also `package`), `scripts/content/**` | `dataset`: `content:validate`, dataset unit tests, `sbom:check` |
| `docs/sbom/**`, `scripts/sbom/**` | `sbom`: `sbom:check` and its unit test |
| `scripts/release/**` (release and CI tooling), `LICENSE`, `NOTICE.md`, `docs/THIRD_PARTY_LICENSES.md`, `docs/DEPENDENCIES.md`, screenshots listed in `packaging/release-manifest.json` | `package`: `sbom:check`, `release:pack`, `release:verify`, offline release drill |
| `app/`, `server/`, `shared/`, `modules/`, `i18n/`, `public/`, `data/`, `tests/`, build and test configuration, `tsconfig*` | `examples/wheels`, `examples/games`, `examples/presets` and other examples (shipped and loaded at runtime) | `dataset` plus `app` and `browser` |
| `app` (verify, typecheck, unit and integration tests, build, production tooling tests, dataset, SBOM, package and the release drill, so the drill runs for every full, lockfile, manifest and unknown-path change) and `browser` (Chromium end-to-end tests) |
| `package.json`, `package-lock.json`, `.npmrc`, `.nvmrc`, `nuxt.config.ts`, `packaging/**` (including the release manifest), `bootstrap/**`, `database/**` (schema and migrations), `server/lib/ops/**`, `.github/workflows/**` | everything above plus `platform` (macOS and Windows smoke) |

`ci-status` is the only check to require in branch protection. It reads the same classification: a job the classification required must have succeeded. A required job that was skipped, cancelled or failed, or a `changes` job without output, fails the check. A job that was not required may be skipped. The only policy skip accepted for a required job is `platform` in a private repository (metered minutes), unless the run was started by hand.

## Before a release

1. Merge everything for the release into `main` through pull requests. Required checks must be green (the `ci-status` check).
2. Prepare one pull request that sets the version (`package.json`, `package-lock.json`), adds the top entry in `CHANGELOG.md` and regenerates the SBOM with `npm run sbom`.
3. Run `npm run test:gate` locally on the final commit (Node.js 24 LTS).
4. Rehearse the release offline with `npm run release:drill` (see below).
5. Note the full 40-character hash of the approved commit on `main`.

## Running the release

1. In the repository, open Actions, choose **Release** and **Run workflow** on `main`.
2. Enter `version` (`X.Y.Z` or `X.Y.Z-rc.N`), `sha` (the approved commit) and `prerelease` (true for `-rc.N`, false for `X.Y.Z`). The `sha` is only a confirmation: the run always builds the commit it was started on (`github.sha`, the tip of `main` at dispatch time) and a first job without any checkout fails the run if the typed value is different. To release an earlier approved commit, `main` must still point at it.
3. The `build` job fails closed if any of these is wrong: invalid version, mismatched prerelease flag, a commit that is not on `main` or differs from the checked-out one, a dirty tree, an existing tag, a version mismatch, a failing gate, a failing dataset, SBOM or package check, or a finding in the package scan.
4. `build` produces and checks the source package, the SBOM and their digests (the checksum file is made at the end by the `release` job).
5. In parallel with `build`, one job per optional asset group builds its files on a GitHub-hosted standard runner from the same commit and tests them natively. The groups and their inputs (all default to true; set one to false to leave it out):

   | Input | Group | Files | Built and tested on |
   | --- | --- | --- | --- |
   | `include-macos` | `macos` | `scattafrase-<version>-macos-arm64.dmg` and `.zip` | macos-15 (build and test) |
   | `include-windows` | `windows` | `scattafrase-<version>-windows-x64.zip` | build on ubuntu-latest, native test on windows-latest |
   | `include-linux` | `linux` | `scattafrase-<version>-linux-x64.tar.gz` | ubuntu-latest |
   | `include-docker-arm64` | `docker-arm64` | `scattafrase-<version>-docker-arm64.tar.gz` | ubuntu-24.04-arm |
   | `include-docker-amd64` | `docker-amd64` | `scattafrase-<version>-docker-amd64.tar.gz` | ubuntu-latest |

   Docker archives are `docker save | gzip` of a local image: nothing is pushed to or pulled from any registry. Each job records the SHA-256 of what it produced.
6. When everything has finished, the `release` job waits for approval of the `release` environment. Review the build logs and the result of every group, then approve.
7. The `release` job keeps only the groups that were requested **and** whose jobs all succeeded (a group that failed is left out and the notes say so; the source package is never affected), cross-checks every file against the digest recorded by its own job, builds `SHA256SUMS` over all the files, refuses any file that is not on the explicit list for the version and the groups (`scripts/release/lib.mjs`), attests the files that this very run built, creates the annotated tag on the exact commit and a **draft** release. The attached files are: `scattafrase-<version>.tar.gz` (official source package), the released groups' files, `SHA256SUMS` and `scattafrase-<version>.cdx.json` (CycloneDX SBOM). The notes come from `scripts/release/notes/<version>.md` when it exists (otherwise `scripts/release/notes-template.md`) and list only the files that are really attached; its first heading is the release title.
8. Read the draft, then publish it by hand. Tick **Set as the latest release** only for a stable version. Leave it unticked for release candidates.

Releases 2.0.0-rc.1 and 2.0.0-rc.2 have no groups: their three files and their pinned digests (`scripts/release/qualify-pins.json`) are unchanged and remain verifiable. Release 2.3.0-rc.1 pins the source package, the SBOM and one digest per standalone asset (`pins["2.3.0-rc.1"].assets`).

The official package is the attached `.tar.gz`. GitHub's automatic "Source code" archives are not official packages and are not covered by the checksums.

## One-time repository setup

- Create an environment named `release` (Settings, Environments). Add the maintainer as a required reviewer. With a single maintainer, leave "Prevent self-review" off, otherwise nobody can approve.
- Restrict the environment to the `main` branch.
- Keep the default workflow token read-only (Settings, Actions, General). The release job asks for the extra permissions it needs.
- `ci-changes.mjs` and `ci-status.mjs` come from the pull request checkout, so a pull request can change the rules that judge it. Once the repository is public, protect `scripts/release/**` and `.github/**` with required reviews (`.github/CODEOWNERS` assigns them to the owner) and keep the `release` environment restricted to `main`.
- Protect `main` with a pull request requirement and require the `ci-status` check.
- The workflows check out with `persist-credentials: false` and full history, so no authenticated `git fetch` is needed; remote tags are looked up through the API (`TAG_LOOKUP=gh`), which works for private and public repositories.

## If a release fails

- Before the tag exists, fix the cause and run the workflow again.
- If the tag was created but the draft release was not, delete the tag (`git push --delete origin v<version>`) only after confirming nothing else refers to it, then run the workflow again. Never move or reuse a published tag: publish a new version instead.
- A bad published release is withdrawn by editing it back to a draft or deleting it, and replaced by a new patch version or release candidate.

## Verifying a download

```sh
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify scattafrase-<version>.tar.gz --repo <owner>/<repository>
```

On macOS use `shasum -a 256 --check --ignore-missing SHA256SUMS`.

## Release drill (offline)

`npm run release:drill` rehearses the whole process on the committed `HEAD` in a temporary clone with a local bare remote. It needs no network, never contacts GitHub and never writes to this repository. It reads the version from `package.json` (for example `2.0.0-rc.1`) and checks:

- acceptance: inputs, preflight (free tag, commit on `main`, clean tree), version consistency across `package.json`, the lockfile, `CHANGELOG.md`, the SBOM and the runtime version, `sbom:check`, `release:pack`, the SBOM asset, `SHA256SUMS`, release notes, the pre-release flag, the package scan, the gate result, owner approval, the annotated tag on the approved commit, the draft record and the verification of the "downloaded" assets;
- rejection (each must fail for its own reason): invalid version, rc marked stable, wrong sha, sha not on `main`, duplicate tag (remote only and local), version inconsistent with the package, failed gate flag, dirty tree, tampered archive, inconsistent SBOM, wrong hash, missing mandatory asset, private file in the archive, promotion without owner approval;
- the stable release only in a second isolated clone with its own bare remote (the version is bumped there, never in this repository).

The "failed gate" and "no owner approval" rejections exercise the drill's own local logic only. The real enforcement is in `release.yml`: the `release` job `needs` the `build` job (which runs the gate), it uses the protected `release` environment (owner approval), and a `guard` job fails the run unless it was started from `refs/heads/main`. `TAG_LOOKUP=gh` (the exact-ref API lookup, where only 404 means "absent") and the tag creation through the API are validated only in the first hosted run (the F3 dry run), never by the drill.

The workflow keeps the same separation: build (read-only) → verify → owner approval (protected environment) → annotated tag → draft release → manual publication. The drill records the SHA-256 of the compressed archive and of the decompressed tar. The gzip header carries an operating-system byte that Node.js sets from the host (3 on Linux, 19 on macOS); the packer now fixes it to 3, so the same commit produces the same `.tar.gz` bytes on every system (versions up to 2.0.0-rc.1 were packed without this normalisation and differ from a Linux build only in that one byte; the decompressed tar is identical). The official archive is still built by the release workflow, and users verify what they download with `SHA256SUMS`.

## Qualifying a published release

- `qualify-release.yml` qualifies the **source package** on seven environments (Windows CMD, PowerShell and pwsh, Linux x64 and arm64, macOS Intel and Apple Silicon): `source = candidate` packs the current commit, `source = release` downloads the published package and checks it against the pinned digests.
- `qualify-standalone.yml` qualifies the **standalone assets** of a published release (macOS app, Windows and Linux portable packages, Docker archives): it downloads each file from the release page, checks it against `SHA256SUMS` (and against `pins[version].assets` in `qualify-pins.json` when present) and runs the native test of the repository. The two workflows are separate on purpose.
- After publishing, add the digests of the published files to `scripts/release/qualify-pins.json` (`archive` and `sbom`, and optionally `assets` with one digest per file) and point the README links to the real files.

## Container images on GHCR

`ghcr-publish.yml` publishes the Docker images of a **published** release to `ghcr.io/sterzuccio/scattafrase` without rebuilding them.

- **What is pushed.** The workflow takes the `docker-amd64` and `docker-arm64` archives attached to the release and verifies them three ways: against `SHA256SUMS`, against the pins when present, and against the provenance attestations of `release.yml` for the tag commit. It then pushes their manifests, configurations and layers byte for byte, so the per-architecture digests stay the digests in the archives. It adds one deterministic multi-architecture index (`scripts/release/ghcr.mjs layout`), and the same release always gives the same index digest.
- **Tags.**
  - The version tag (`X.Y.Z` or `X.Y.Z-rc.N`) is write-once. If it already exists with the same digest, the run accepts it. If it exists with a different digest, the run stops and nothing is overwritten.
  - `rc` is the channel for release candidates. It moves only after the container test passes on native amd64 and arm64 runners, and only forward (`ghcr.mjs newer`).
  - No other tag is created: no `latest`, `stable`, `2` or `2.3`. `ghcr-tags.sh` fails the run if one appears. Attestations live in `sha256-<digest>` tags.
- **When it runs.** Publishing a release starts it from `main` (job `hand-over`). It can also be run by hand with `version` and `promote-rc`. The `publish` and `rc` jobs need approval of the `release` environment; they are the only jobs with `packages: write`. Credentials: `GITHUB_TOKEN` only.
- **Steps.**
  1. Approve `publish`. It pushes the version tag and the provenance and SBOM attestations.
  2. `qualify` runs `docker/qa-docker.mjs` and the official Compose file on `ubuntu-latest` (amd64) and `ubuntu-24.04-arm` (arm64).
  3. First publication only: GitHub creates the package as **private**. The owner makes it public once, under *Package settings → Danger Zone → Change visibility → Public*. This cannot be undone.
  4. Run the workflow again with `promote-rc: true`. The anonymous read proves the package is public. `publish` is skipped because the digest is already there. Approve `rc`.
- **After publishing**, update the image reference in `docker/compose.ghcr.yaml` and the digests in the Docker guides.

The release archives stay attached for offline installs (`docker load`). They do not depend on the registry.

## Local checks

```sh
node scripts/release/public-hygiene.mjs      # no secrets, databases, local paths
node scripts/release/check-doc-links.mjs     # relative Markdown links
npx vitest run tests/unit/release-scripts.test.ts tests/unit/ci-scripts.test.ts tests/unit/release-drill.test.ts
npm run release:drill                        # offline release rehearsal
```

## Before the first release run

- Create the GitHub Environment named `release` in the repository settings **before** the first dispatch, add the owner as required reviewer and restrict deployments to `main`. If the workflow runs first, GitHub creates the environment automatically **without** protection and the approval gate would be silently absent. Required reviewers are not available on a free private repository; configure them once the repository is public.
- Dependabot version updates are weekly, grouped, minor and patch only, with small pull request limits (`.github/dependabot.yml`); there is no automerge and every proposal goes through the normal review.
- Private vulnerability reporting is enabled on the public repository; check that the advisory link in `SECURITY.md` opens the report form.
