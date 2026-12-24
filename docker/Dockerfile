# ScattaFrase: immagine Docker (linux/amd64 e linux/arm64). Nessun registro: si costruisce in locale o si carica da archivio.
#
# Il contesto di build NON è il repository: è la cartella preparata da docker/build-images.mjs, che contiene il
# pacchetto sorgente ufficiale (scattafrase-<versione>.tar.gz, prodotto da packaging/release.mjs pack) più
# docker/assemble.mjs e docker/healthcheck.mjs. Nessun file del repository (git, test, documenti privati, dati,
# segreti, .env) può quindi entrare nell'immagine.
#
# Schema "cross-build": installazione e build girano UNA volta sulla piattaforma di chi costruisce
# (--platform=$BUILDPLATFORM, nativa, senza emulazione); lo stadio finale si limita a copiare file (nessun RUN,
# quindi nessuna emulazione neppure per amd64 su un Mac arm64).
#
# Due basi, entrambe bloccate per digest dell'indice multi-arch:
#  - NODE_IMAGE: SOLO per gli stadi di build (installatore ufficiale, npm, compilatore dei file). Non finisce nell'immagine finale.
#  - RUNTIME_IMAGE: base dell'immagine finale, Node.js 24 "distroless" su Debian 13 (glibc 2.41): solo Node.js e le
#    librerie di sistema indispensabili. Nessuna shell, nessun apt/dpkg eseguibile, nessun npm/corepack/yarn, nessun perl.
#    (Una base Debian "slim" porta con sé molti più pacchetti di sistema da aggiornare; vedi docs/DOCKER.md §1.)
ARG NODE_IMAGE=node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs24-debian13@sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55

# ---- 1. builder: installatore ufficiale (npm ci con strict-allow-scripts, build di produzione) ----
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS builder
ARG APP_VERSION
WORKDIR /src
COPY scattafrase-${APP_VERSION}.tar.gz /tmp/package.tar.gz
RUN mkdir app && tar xzf /tmp/package.tar.gz -C app --strip-components=1 && rm /tmp/package.tar.gz
WORKDIR /src/app
# Gli stessi passi dell'installatore ufficiale (npm ci --omit=dev, npm run build, timbro di build). La cartella dati
# di build resta nello stadio builder e non finisce nell'immagine finale.
RUN node bootstrap/scripts/scattafrase.mjs install --data-dir /tmp/build-data --no-check

# ---- 2. assemble: solo ciò che serve al server, con il binario nativo giusto per l'architettura di destinazione ----
FROM builder AS assemble
ARG TARGETARCH
COPY assemble.mjs /tmp/assemble.mjs
RUN node /tmp/assemble.mjs --arch "${TARGETARCH}" --src /src/app --out /out

# ---- 3. runtime: nessun RUN, utente non privilegiato ----
FROM ${RUNTIME_IMAGE} AS runtime
ARG APP_VERSION
ARG REVISION=unknown
LABEL org.opencontainers.image.title="ScattaFrase" \
      org.opencontainers.image.description="ScattaFrase: gioco di frasi da giocare in casa con Tabellone, Presentatore e telefoni. Locale, senza cloud." \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/sterzuccio/scattafrase" \
      org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0" \
      org.opencontainers.image.vendor="ScattaFrase"
ENV NODE_ENV=production \
    NITRO_HOST=0.0.0.0 \
    HOST=0.0.0.0 \
    SCATTAFRASE_ADVERTISE_LAN=0 \
    PATH=/nodejs/bin:/usr/local/bin:/usr/bin:/bin \
    HOME=/tmp
# HOME: l'uid 1000 non ha una voce in /etc/passwd (l'immagine distroless non ha l'utente "node"); senza HOME os.homedir() fallirebbe.
# /tmp è un tmpfs nel compose (root in sola lettura); nulla di persistente vi viene scritto.
WORKDIR /app
COPY --from=assemble --chown=0:0 /out/app /app
COPY --from=assemble --chown=1000:1000 /out/data /data
COPY --chown=0:0 healthcheck.mjs /app/docker-healthcheck.mjs
USER 1000:1000
VOLUME /data
EXPOSE 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=3s --retries=3 CMD ["node", "/app/docker-healthcheck.mjs"]
ENTRYPOINT ["node", "bootstrap/scripts/desktop-cli.mjs"]
CMD ["serve", "--detached", "--data-dir", "/data", "--port", "3000"]
