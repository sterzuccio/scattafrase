# ScattaFrase {{version}}

This is a {{kind}}. It is a draft until the maintainer publishes it.

## Official package

The official download is the source package attached to this release. `{{archive}}` is the package to install from: follow `docs/INSTALL.md` inside it. `{{sums}}` lists the SHA-256 checksums of every file; `{{sbom}}` is the CycloneDX software bill of materials.

Files attached to this release:

{{assets}}

{{excluded}}

Verify the download before using it:

```sh
sha256sum --check --ignore-missing {{sums}}
```

On macOS use `shasum -a 256 --check --ignore-missing SHA256SUMS`. On Windows PowerShell compare `Get-FileHash` with the matching line.

GitHub also offers automatic "Source code (zip)" and "Source code (tar.gz)" archives for the tag. They are not the official package: they contain the whole repository, are not covered by `SHA256SUMS` and are not reproducible release artifacts.

## Provenance

Where the repository supports it, a build provenance attestation for the package is published with this release. Verify it with `gh attestation verify {{archive}} --repo <owner>/<repository>`.

## Changes

See `CHANGELOG.md` for the entry of {{version}}.

Release commit: `{{sha}}`. Tag: `{{tag}}`.
