# NOTICE — ScattaFrase

Copyright © 2026 Stefano Foresta

Required Notice: Copyright © 2026 Stefano Foresta

The official product name is **ScattaFrase** (it stays Italian in every language). Internal technical identifiers (`scattafrase`, `SCATTAFRASE_*`, archive names `scattafrase-<version>.tar.gz`) are not product names.

All rights reserved except as expressly granted under the PolyForm Noncommercial License 1.0.0.

## Repository license

The original ScattaFrase code, **and the original phrase and hint catalogue and the other original components** distributed in this repository, are made available under the **PolyForm Noncommercial License 1.0.0**, within the rights actually held by the copyright holder. The authoritative license text is in `LICENSE`.

This is a **source-available, non-commercial** licensing model. It is not an OSI-approved open-source license.

## Commercial use

Commercial use is not granted by default under the repository license.

Examples that require a separate authorization or commercial license include selling the software, including it in a commercial product, offering it as a paid service, monetizing it, or otherwise using it for commercial purposes outside the permissions of the repository license.

**Commercial licensing: contact the copyright holder.**

No pricing or commercial terms are established by this notice.

## Dual / alternative licensing

The copyright holder retains the right to distribute the same original software under different or additional license terms, including future commercial licenses.

## What the license covers

| Material | Coverage | Status |
|---|---|---|
| Original code (`app/`, `server/`, `shared/`, `modules/`, `database/`, `bootstrap/`, `packaging/`, `scripts/`, `tests/`) | PolyForm Noncommercial 1.0.0 | covered |
| Original documentation (`README.md`, `docs/`) | PolyForm Noncommercial 1.0.0 | covered, unless a file states otherwise |
| Original phrase and hint catalogue and example content (`examples/`, `catalogs/`, `docs/content/`) | PolyForm Noncommercial 1.0.0, for the original material only | covered for original material; see "Content scope" below |
| Official catalogs (`catalogs/`: Classic in five languages, Junior and Family metadata, categories, lineage and checksums) | PolyForm Noncommercial 1.0.0, for the original material only | covered for original material; facts, public-domain material and third-party material inside them are not claimed |
| Original interface translations (`app/i18n/`, `docs/en`, `docs/fr`, `docs/es`, `docs/de`) | PolyForm Noncommercial 1.0.0 | covered |
| Fonts (Inter, Rajdhani) | **Not** covered: SIL Open Font License 1.1, owned by their authors | third-party |
| Icons (Lucide, Feather-derived icons) | **Not** covered: ISC and MIT, owned by their authors | third-party |
| Audio | The repository contains no audio files and no audio samples; board sounds are synthesised at run time by original code (Web Audio oscillators in `app/components/board/BoardSound.vue`) | covered as code |
| Names, logos and trademarks (including the name ScattaFrase) | No trademark license is granted | not covered |
| Dependencies and tools (npm packages), the Node.js runtime embedded in the desktop packages and the base image of the Docker images | Not relicensed; each keeps its own license | third-party |

### Content scope

The license covers only material that the copyright holder created or otherwise has the right to license. It does **not** extend to: third-party materials (software, fonts, icons); public-domain material; and facts, which are not protected by copyright (a fact stays free even if it appears in a phrase or hint). Nothing in this notice grants or asserts rights the copyright holder does not hold.

## Third-party components

Third-party libraries, tools, fonts, icons and other dependencies are not relicensed by this repository. They remain subject to their own licenses and notices.

See `docs/THIRD_PARTY_LICENSES.md` for the current dependency inventory, the attributions required by the font, icon and data licenses (Inter and Rajdhani: SIL OFL 1.1; Lucide: ISC with Feather-derived icons under MIT; `caniuse-lite`: CC-BY-4.0), the components with missing license metadata, and the SBOM (`docs/sbom/scattafrase.cdx.json`, reproducible with `npm run sbom`).
