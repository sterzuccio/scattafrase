# Maintainer guide: triage and issue handling

This guide describes how maintainers handle reports. It is public so reporters know what to expect. Nothing here is a promise of response times or of acceptance.

## Principles

- Be courteous and concrete. Thank the reporter; ask for missing information instead of guessing.
- **Priority is assigned only by maintainers.** Reporters never set `priority:*` labels.
- Security reports never stay public: see "Security" below.
- External code, catalogue and translation pull requests are not ordinarily accepted in this phase (see `CONTRIBUTING.md`).

## Triage flow

1. **New issue**: every form applies `triage` plus a type label (`bug`, `enhancement`, `suggestion`, `dataset`, `documentation`). Read it within a reasonable time.
2. **Privacy check**: if the issue contains passwords, tokens, cookies, databases, backups, `config.env` or private addresses, edit or delete the offending content immediately and ask the reporter to rotate any secret that was exposed.
3. **Duplicate search**: search open and closed issues by keywords, error text and phrase id. If it duplicates another issue, comment with the link, add `duplicate` and close.
4. **Completeness**: check for version (from `/api/health`), operating system, browser, device, game mode, language, steps, expected and actual result. If something is missing, add `needs-info`, ask precisely, and remove `triage`. If there is no answer after a reasonable period, close with a note that it can be reopened.
5. **Reproduction**: try to reproduce on the reported version and on the latest release. On success add `confirmed`; on failure ask for more detail or close as not reproducible.
6. **Classification**: set the type label, the area label (`area:host`, `area:board`, `area:player`, `area:editor`, `area:installation`, `area:localization`) and, if justified, one `priority:*` label.
7. **Work**: when a maintainer starts work, add `in-progress` and link the branch or pull request.

## Label families

- **Type**: `bug`, `enhancement`, `suggestion`, `dataset`, `documentation`, `question`.
- **State**: `triage`, `needs-info`, `confirmed`, `in-progress`, `duplicate`, `wontfix`.
- **Priority** (maintainers only): `priority:critical`, `priority:high`, `priority:normal`, `priority:low`.
- **Area**: `area:host`, `area:board`, `area:player`, `area:editor`, `area:installation`, `area:localization`.

The definitions (names, colours, descriptions) are in `.github/labels.yml`.

## Specific kinds of reports

- **Catalogue errors** (`dataset`): confirm the phrase id exists, check the phrase and hints against the catalogue guidelines, and note the decision. Corrections ship in a later release; retired ids are never reused.
- **Documentation errors** (`documentation`): check all five languages, since the same claim usually appears in each of them.
- **Suggestions and feature requests**: record them; labelling them does not commit the project to implementing them. Close with `wontfix` and a short reason when they do not fit the scope (local-network, offline, no accounts).
- **Platform reports** (Raspberry Pi, native Windows, Intel macOS, full evenings on real TV and phones): these configurations are not yet validated, so useful reports are welcome; record the outcome in the issue and use it when updating the documentation.

## Closing

Close an issue when it is fixed in a release, duplicated, answered, not reproducible, out of scope (`wontfix`) or abandoned after a request for information. Always leave a short explanation. When closing as fixed, **link the release that contains the fix** (the release tag or its notes page) and mention the changelog entry.

## Security

Vulnerabilities are handled through GitHub private vulnerability reporting (see `SECURITY.md`). If one is reported in a public issue, ask the reporter to move it to a private report, hide or remove the public details, and handle it privately. Coordinate disclosure with the reporter before publishing an advisory. Fixes target the latest release.

## Dependency updates

Dependabot opens pull requests for security and version updates. They are **proposals**: the repository keeps a committed SBOM (`docs/sbom/scattafrase.cdx.json`) that must match `package-lock.json`, so a bot pull request that only changes the lockfile fails `sbom:check` on purpose and must not be merged as it is. The maintainers apply the same update with the project's update procedure (install the package version, `npm ci`, `npm run sbom`, the full test gate), publish it through a normal reviewed pull request, and then close the bot pull request with a note pointing to the resulting change. Closing a bot pull request does not stop later updates of the same dependency. Major updates are not proposed automatically.

## Releases

Version numbers, tags and release notes are decided by the maintainers. Each release notes page should list the fixed issues, so reporters can find the version that resolves their report.
