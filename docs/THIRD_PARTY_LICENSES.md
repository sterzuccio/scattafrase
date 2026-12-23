# Third-Party Software and Licenses

Status: inventory of the direct dependencies, verified against the package metadata and official project sources; direct versions aligned on 2026-12-23 with the resolved `package-lock.json` (see `docs/DEPENDENCIES.md`). The complete transitive inventory and the SBOM are generated from the lockfile (section "SBOM and full inventory").

This file is an inventory, not a substitute for the license texts shipped by each dependency. Third-party software retains its own license. The list must be regenerated/verified as part of release packaging.

| Package | Role | Baseline | License | Official project/package URL |
|---|---|---:|---|---|
| Node.js | runtime | 24 LTS | MIT (runtime project; bundled components may vary) | https://nodejs.org/ |
| Nuxt | application framework | 4.7.1 | MIT | https://www.npmjs.com/package/nuxt |
| `@nuxtjs/i18n` | Nuxt localization | 10.8.0 | MIT | https://www.npmjs.com/package/@nuxtjs/i18n |
| `vue-i18n` | Translation runtime | 11.5.2 | MIT | https://www.npmjs.com/package/vue-i18n |
| Vue | UI framework (Nuxt dependency) | 3.5.48 | MIT | https://vuejs.org/ |
| `@nuxt/ui` | UI component system / Tailwind integration | 4.13.3 | MIT | https://www.npmjs.com/package/@nuxt/ui |
| `socket.io` | realtime server | 4.8.4 | MIT | https://www.npmjs.com/package/socket.io |
| `socket.io-client` | realtime client | 4.8.4 | MIT | https://www.npmjs.com/package/socket.io-client |
| `engine.io` | realtime engine (Nitro mount) | 6.6.13 | MIT | https://www.npmjs.com/package/engine.io |
| `@fontsource/rajdhani` | Rajdhani font files (display) | 5.3.1 | OFL-1.1 (font) | https://www.npmjs.com/package/@fontsource/rajdhani |
| `@fontsource/inter` | Inter font files (UI) | 5.3.2 | OFL-1.1 (font) | https://www.npmjs.com/package/@fontsource/inter |
| `@iconify-json/lucide` | local icon data for Nuxt UI | 1.2.167 | ISC | https://www.npmjs.com/package/@iconify-json/lucide |
| `spin-wheel` | wheel rendering and spin animation (used by `GameWheel.vue`, loaded as a client-side dynamic import) | 5.0.2 | MIT | https://www.npmjs.com/package/spin-wheel |
| `@lucide/vue` | icons | 1.94.0 | ISC | https://www.npmjs.com/package/@lucide/vue |
| `qrcode.vue` | QR rendering | 3.11.1 | MIT | https://www.npmjs.com/package/qrcode.vue |
| `motion-v` | animation library required by `@nuxt/ui` (transitive, not a direct dependency of ScattaFrase) | 2.14.1 | MIT | https://www.npmjs.com/package/motion-v |
| Zod | boundary/schema validation | 4.6.7 | MIT | https://www.npmjs.com/package/zod |
| `better-sqlite3` | SQLite binding | 13.2.0 | MIT | https://www.npmjs.com/package/better-sqlite3 |
| TypeScript | type system/compiler | 6.0.3 | Apache-2.0 | https://www.npmjs.com/package/typescript |
| `vue-tsc` | Vue type checking (`nuxt typecheck`) | 3.4.3 | MIT | https://www.npmjs.com/package/vue-tsc |
| Vitest | unit/integration test runner | 5.1.2 | MIT | https://www.npmjs.com/package/vitest |
| Playwright / `@playwright/test` | E2E testing | 1.66.0 | Apache-2.0 | https://www.npmjs.com/package/@playwright/test |
| `@types/better-sqlite3` | TypeScript definitions | 9.6.0 | MIT | https://www.npmjs.com/package/@types/better-sqlite3 |
| `@types/node` | TypeScript definitions | 24.19.5 | MIT | https://www.npmjs.com/package/@types/node |


## Desktop packages and Docker images (redistributed third-party software)

The source package contains no third-party binaries. The **desktop packages** (macOS, Windows and Linux) and the **Docker images** of release 2.3.0-rc.1 are different: they redistribute third-party software, so their users and redistributors take on the notice duties below. Nothing here is legal advice, and the licence texts shipped inside each package or image prevail.

| Component | Where | Version | Licence | Notes |
|---|---|---|---|---|
| Node.js runtime (official binary from nodejs.org) | embedded in the macOS, Windows and Linux packages (`runtime/`) | 24.21.0 | MIT for the Node.js project; the binary also contains components under their own licences (V8, ICU, OpenSSL, zlib, c-ares, nghttp2, undici, simdjson and others), all listed in the `LICENSE` file of the official Node.js archive | The archive is downloaded from nodejs.org at build time, checked against the SHA-256 pinned in `desktop/runtime-pins.json` and its OpenPGP-signed checksum list. It is redistributed unmodified; the Node.js `LICENSE` file is kept in the package. |
| Node.js application dependencies | `app/` of the desktop packages and the Docker images | see `docs/sbom/scattafrase.cdx.json` | as in the inventory above | The built server (`.output`) with the runtime packages listed in "Runtime inventory", and a minimal `node_modules` (`better-sqlite3` for the target platform only, and `zod`). |
| `better-sqlite3` native module and SQLite | desktop packages and Docker images | see lockfile | MIT (binding); SQLite is in the public domain | One prebuilt binary per target platform. |
| Windows launcher (`ScattaFrase.exe`) | Windows package | built from `desktop/windows/launcher/` | PolyForm Noncommercial 1.0.0 (own code) | Cross-compiled with mingw-w64 and linked statically; the runtime parts of mingw-w64 that end up in the executable are under permissive licences (see the mingw-w64 project). It uses only system DLLs. |
| macOS launcher | macOS package | built from `desktop/macos/Launcher/` | PolyForm Noncommercial 1.0.0 (own code) | Built with Apple's command line tools and the system frameworks; signed ad hoc only. |
| Docker base image | Docker images (final stage) | `gcr.io/distroless/nodejs24-debian13`, pinned by digest in `docker/Dockerfile` | Debian packages under their own licences (for example the GNU C library under LGPL-2.1-or-later, the GCC runtime libraries under GPL-3.0-or-later with the GCC Runtime Library Exception, OpenSSL under Apache-2.0, ca-certificates and tzdata); the distroless build files under Apache-2.0 | Contains only Node.js and the minimal system libraries. The licence and copyright files of the Debian packages are in `/usr/share/doc/*/copyright` inside the image. The corresponding source of the Debian packages is available from the Debian project and its source archive (https://www.debian.org/). |
| Docker build image | build stage only, not in the final image | `node:24.21.0-bookworm-slim`, pinned by digest | Debian and Node.js licences as above | Used to install and build the application; nothing from it except the built application and the native module reaches the final image. |

GPL and LGPL components of the base image are distributed unmodified as separate files of the operating system layer, not linked into ScattaFrase's own code. Anyone who passes the image on must keep the licence files that are in it.

## Packaging rule

Before every distributable release:

1. resolve the final dependency lockfile;
2. regenerate a dependency/license report from the exact resolved graph;
3. preserve all required third-party notices;
4. review copyleft/restrictive license introductions;
5. confirm that fonts, audio and any future non-code assets are distributable for the intended release model.

The PolyForm Noncommercial License applies only to the original ScattaFrase material offered by its licensor; it does not replace third-party licenses.

## What is distributed, and what is not

The source release archive (`packaging/release-manifest.json`) contains only the project's own files (`app/`, `server/`, `shared/`, `modules/`, `database/`, `examples/`, `bootstrap/`, documents, `package.json`, `package-lock.json`). It contains **no third-party code, fonts or binaries**: dependencies are downloaded by the operator with `npm ci` from the lockfile, directly from the npm registry, together with the license texts that each package ships. The categories below distinguish what each party ends up holding.

| Category | Examples | In the release archive | Where it lands |
|---|---|---|---|
| Project source and documents | `app/`, `server/`, `docs/`, `examples/` | yes | archive |
| Installed by the operator (runtime, `npm ci --omit=dev`) | the 48 packages listed in "Runtime inventory" below, plus the build tools of `nuxt` | no (only the lockfile) | operator's `node_modules/` |
| Build and development tools | Vite, Rolldown, Lightning CSS, Tailwind compiler, esbuild, Vitest, Playwright, TypeScript, `vue-tsc`, `caniuse-lite` | no | operator's `node_modules/` (or developer machine) |
| Built output (`.output/`, produced on the operator's machine by `npm run build`) | server bundle + 48 runtime packages, client bundle, Inter and Rajdhani font files | no | operator's machine, served to the operator's own browsers |
| Embedded assets | fonts (below), Lucide icons compiled into the client bundle, audio cues | fonts and icons: no (taken from npm packages); audio cues: generated at run time | see below |

Notes verified on 2026-12-19:
- Board audio is synthesised with the Web Audio API (`app/components/board/BoardSound.vue`: oscillators and gain envelopes); the repository contains no audio files and no audio samples. `howler`, `canvas-confetti` and the direct `motion-v` and `@types/howler` dependencies were verified unused (no static or dynamic import, no auto-import, plugin, config, alias, CSS, test or script reference, nothing in the build output) and were removed. `motion-v` stays installed only because `@nuxt/ui` depends on it. `spin-wheel` **is** used.
- Anyone who redistributes a built `.output/`, a desktop package or a container image takes on the third-party notice duties below; the operator must then include the license texts of the packages involved (they are present in each package directory under `node_modules/`).

## Components that needed a specific check

| Component | Version | Finding (tarball and upstream checked 2026-12-19) | Treatment |
|---|---|---|---|
| Inter (`@fontsource/inter`) | 5.3.2 | `LICENSE` in the package: SIL OFL 1.1, "Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)". Embedded in the `.woff` files (name table): same copyright, license URL https://openfontlicense.org. No Reserved Font Name. Served files: Latin and Latin-ext, weights 400-700, `woff2` + `woff`. | Distributed unmodified from the package. OFL applies to the font files only. The font may not be sold on its own. The license text and copyright must accompany any redistribution of the font files (they do in the npm package; keep them if `.output/` is redistributed). |
| Rajdhani (`@fontsource/rajdhani`) | 5.3.1 | `LICENSE` in the package: SIL OFL 1.1, "Copyright (c) 2014 Indian Type Foundry (info@indiantypefoundry.com)". Embedded copyright in the `.woff` files matches; license URL http://scripts.sil.org/OFL. No Reserved Font Name. Served: Latin and Latin-ext, weights 600 and 700. | Same as Inter. |
| Lucide (`@lucide/vue`, `@iconify-json/lucide`) | 1.94.0 / 1.2.167 | ISC, "Copyright (c) 2026 Lucide Icons and Contributors". The `LICENSE` of `@lucide/vue` additionally lists the icons derived from **Feather** (a list that includes `check`, `chevron-*`, `x`, `search`, `info`, `lock`, `download`, `upload`, `monitor`, `smartphone`, `tv`...), which are under the **MIT License, "Copyright (c) 2013-present Cole Bemis"**. `@iconify-json/lucide` declares ISC only (`info.json`), with a link to the upstream LICENSE. | Both texts (ISC and the Feather MIT) must be retained when icons are redistributed. Used icons are compiled into the client bundle served by the operator's own server; the built bundle carries no license comment (checked: no copyright string in `.output`), so the notices of this file and of `NOTICE.md` are the attribution for an operator who redistributes a build. |
| `caniuse-lite` | 1.0.30001835 | CC-BY-4.0 (data), `LICENSE` in the package, "Attribution 4.0 International". | Build-time dependency of the browserslist/autoprefixer toolchain; the data is not in the release archive and is not in the server bundle (`.output/server`) or in the client bundle. Attribution (CC-BY-4.0 requires credit to the caniuse.com contributors and the license link) is given here. Not treated as incompatible: attribution is the only condition. |
| Lightning CSS (`lightningcss` and platform binaries) | 1.32.0 / 1.33.0 | MPL-2.0 (file-level copyleft), `LICENSE` in the package. | Used unmodified, at build time only (Tailwind/Vite CSS pipeline). Not in the release archive, not in `.output/`. MPL-2.0 obligations (source of the MPL files if distributed; they stay under MPL) apply only to whoever redistributes the Lightning CSS binaries, which this project does not. Not incompatible with PolyForm Noncommercial. The 12 `MPL-2.0` entries of the lockfile are Lightning CSS platform packages, one per OS/architecture (optional). |
| `tosource` | 2.0.0-alpha.3 | No `license` field in `package.json`, but the tarball has a `LICENSE`: a **zlib-style** permissive license, "Copyright (c) 2011 Marcello Bastea-Forte" (no SPDX `license` field; text matches the zlib license: origin not misrepresented, altered versions marked, notice not removed). Transitive: `@nuxtjs/i18n` -> `@rollup/plugin-yaml` -> `tosource`. | Build-time only (YAML locale conversion); not in `.output/`. Classified as permissive (zlib). Missing metadata is a gap of the upstream package, not of the license. |
| `vaul-vue` | 0.4.1 | No `license` field and **no LICENSE file** in the npm tarball. Upstream repository (github.com/Elliot-Alexander/vaul-vue) has `LICENSE` = MIT, "Copyright (c) 2025 unovue"; the package README states "MIT LICENSE". Transitive: `@nuxt/ui` -> `vaul-vue`. | Not found in the client bundle or in `.output/` as of 2026-12-19 (drawer components unused). Treated as MIT per upstream; the package tarball does not carry the text, so a redistributor must take it from upstream. |
| `xmlhttprequest-ssl` | 2.1.2 | `package.json` has the legacy `licenses: [{type: MIT}]` array (no SPDX `license` field); the tarball has a `LICENSE`: MIT, "Copyright (c) 2010 passive.ly LLC". Transitive: `socket.io-client` -> `engine.io-client`. | **Runtime** (it is part of the Socket.IO client code and is in `.output/server/node_modules`). MIT: the copyright and permission notice must be kept; recorded here. |
| `node-forge` | 1.4.5 | Dual license `(BSD-3-Clause OR GPL-2.0)`. | Build-time only (`listhen`, dev server certificates). The BSD-3-Clause alternative is the one relied on. Not in `.output/`. |
| `argparse` | 2.0.1 | Python-2.0 (PSF) - permissive. Dev tooling. | no action |
| `@isaacs/*`, `glob`, `minimatch`, `tar`, `minipass`, `yallist`, `chownr`, `path-scurry`, `lru-cache` | various | BlueOak-1.0.0 - permissive. Build tooling. | no action |

No package in the resolved graph uses a strong copyleft license as the **only** option (no GPL/AGPL/LGPL-only). The only copyleft-flavoured items are MPL-2.0 (Lightning CSS, build-time, unmodified) and the GPL alternative of the dual `node-forge` license (the BSD option applies).

## Runtime inventory (packages in the built server bundle, 2026-12-19)

Packages present in `.output/server/node_modules` after `npm run build` on the final lockfile (48; all MIT except `@lucide/vue`, ISC): `@iconify/utils` 3.1.7, `@iconify/vue` 5.0.3, `@lucide/vue` 1.52.0, `@socket.io/component-emitter` 3.1.2, `@vue/devtools-api` 8.2.1, `@vue/reactivity`, `@vue/runtime-core`, `@vue/runtime-dom`, `@vue/server-renderer` and `@vue/shared` 3.5.48, `@vueuse/shared` 14.4.0, `accepts` 1.3.8, `aria-hidden` 1.2.6, `better-sqlite3` 13.0.3, `consola` 3.4.2, `cookie` 0.7.2, `cors` 2.8.6, `debug` 4.4.3, `devalue` 6.0.4, `engine.io` 6.6.13, `engine.io-client` 6.6.9, `engine.io-parser` 5.2.3, `fnv1a-64` 0.1.2, `hookable` 6.1.2, `mime-db` 1.52.0, `mime-types` 2.1.35, `ms` 2.1.3, `negotiator` 0.6.3, `nostics` 1.4.0, `object-assign` 4.1.1, `object-identity` 0.2.3, `qrcode.vue` 3.11.0, `socket.io` 4.8.4, `socket.io-adapter` 2.5.9, `socket.io-client` 4.8.4, `socket.io-parser` 4.2.7, `supports-color` 10.2.2, `tailwind-variants` 3.3.1, `tailwindcss` 4.3.3, `ufo` 1.6.4, `unhead` 3.5.5, `vary` 1.1.2, `vue` 3.5.48, `vue-bundle-renderer` 2.5.0, `vue-router` 5.7.5, `ws` 8.23.4, `xmlhttprequest-ssl` 2.1.2, `zod` 4.6.7. Reproduce: `npm ci && npm run build`, then list the first-level directories of `.output/server/node_modules` and their `package.json` `version` and `license` fields.

## SBOM and full inventory

The SBOM is committed at `docs/sbom/scattafrase.cdx.json` (CycloneDX 1.5, about 0.7 MB, 907 components). It is generated **from `package-lock.json`** by `scripts/sbom/lib.mjs`, so it is deterministic (no timestamps, no absolute paths, same bytes on every platform) and covers the platform-specific optional packages too. Reproduce and verify:

```
npm run sbom          # rewrites docs/sbom/scattafrase.cdx.json from package-lock.json
npm run sbom:check    # fails if the committed file is not current or not consistent with the lockfile
npm run sbom -- --runtime   # after `npm run build`: packages in .output/server/node_modules
```

`tests/unit/sbom.test.ts` runs the same check in the test gate. Each component records name, version, `purl`, SPDX licence, SHA-512 integrity hash (from the lockfile), the registry URL it was resolved from, and `npm:scope` (`prod`, `dev` or `optional`, as classified by the lockfile). The dependency graph is resolved from the lockfile (Node resolution rules). The three packages without licence metadata carry the verified licence plus a `license:source` property. Why not `npm sbom`: it fails with `--package-lock-only` (bundled wasm optional packages) and, on an installed tree, lists only the current platform; the generated file was cross-checked against `npm sbom --sbom-format cyclonedx` of the installed tree (743 components, all present in the committed SBOM).

Build tools are not separated from runtime in `npm:scope` (`nuxt` and its tooling are production dependencies). The server bundle contents are listed by `npm run sbom -- --runtime` (48 packages) and in the previous section.

Current lockfile: 907 resolved packages, of which 14 development-only and 206 optional (platform binaries). Licence metadata in the lockfile: MIT 797, ISC 43, Apache-2.0 24, MPL-2.0 12 (Lightning CSS binaries), BlueOak-1.0.0 8, BSD-3-Clause 7, BSD-2-Clause 5, CC0-1.0 2, OFL-1.1 2, and single entries of `MIT OR Apache-2.0`, `(MIT OR CC0-1.0)`, `(BSD-3-Clause OR GPL-2.0)`, Python-2.0, CC-BY-4.0 and 0BSD, plus 1 package whose licence is a zlib-style text without an SPDX field (resolved in the table above). Tools: npm and Node only; no extra dependency and no paid service.

## Attributions required by the licenses in use

- Inter: Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter), SIL Open Font License 1.1.
- Rajdhani: Copyright (c) 2014 Indian Type Foundry (info@indiantypefoundry.com), SIL Open Font License 1.1.
- Lucide icons: ISC License, Copyright (c) 2026 Lucide Icons and Contributors; icons derived from Feather: MIT License, Copyright (c) 2013-present Cole Bemis.
- caniuse-lite data: Creative Commons Attribution 4.0 International, from the caniuse.com contributors (https://github.com/browserslist/caniuse-lite).
- xmlhttprequest-ssl: MIT License, Copyright (c) 2010 passive.ly LLC.
- tosource: zlib-style license, Copyright (c) 2011 Marcello Bastea-Forte.
- vaul-vue: MIT License, Copyright (c) 2025 unovue (text taken from the upstream repository; not shipped in the npm tarball).

- Node.js runtime embedded in the desktop packages: MIT License, Copyright Node.js contributors, with the third-party licences of its bundled components listed in the `LICENSE` file of the official archive (kept in the package).
- Docker base image (`gcr.io/distroless/nodejs24-debian13`): licences of the Debian packages it contains, in `/usr/share/doc/*/copyright` inside the image.
- Official catalogs (`catalogs/`): PolyForm Noncommercial 1.0.0 for the original material, see `NOTICE.md` ("Content scope").

The full text of each license is shipped in the corresponding package. Nothing here is legal advice.
