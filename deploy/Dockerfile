# Tavren and its Web client in one image.
#
# docker build -f deploy/Dockerfile -t tavren .
# docker run -d --name tavren -p 8787:8787 -v tavren-data:/data tavren
#
# Build context: the repository root. The host runs from source (nothing in apps/eta is
# compiled) and the web is built. The LLM gateway's CLIProxyAPI binary comes with
# `bun install`, as the platform package of `@cpajs/cpa`.
ARG BUN_VERSION=1.4.3

FROM oven/bun:${BUN_VERSION} AS web
WORKDIR /repo
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
RUN case "${TARGETARCH:-amd64}" in amd64) arch=x86_64 ;; arm64) arch=arm64 ;; *) exit 1 ;; esac \
  && archive="nsh-linux-$arch.tar.gz" \
  && url="https://github.com/longbridge/nsh/releases/download/v0.7.1/$archive" \
  && curl -fsSL --retry 3 "$url" -o "/tmp/$archive" \
  && curl -fsSL --retry 3 "$url.sha256" -o /tmp/nsh-checksum \
  && cd /tmp \
  && printf '%s  %s\n' "$(awk 'NR == 1 { print $1 }' nsh-checksum)" "$archive" | sha256sum -c - \
  && tar -xzf "$archive" \
  && test -x /tmp/nsh/bin/nsh
ENV PATH=/tmp/nsh/bin:$PATH
COPY . .
RUN bun install --frozen-lockfile --ignore-scripts
RUN bun run --cwd apps/client package:web

FROM oven/bun:${BUN_VERSION}
# The sessions' tools run bash and git; curl is for the healthcheck.
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY . .
RUN bun install --frozen-lockfile --production --ignore-scripts
COPY --from=web /repo/apps/client/dist/Tavren /srv/web

# The host and the sessions' bash run as the image's unprivileged `bun` user (uid 1000). /data is
# created and owned by it *before* the VOLUME line, so a fresh named volume inherits that
# ownership. A bind mount must be writable by uid 1000.
RUN mkdir /data && chown bun:bun /data

# The one volume: the database, the session files, the agents' workspaces, the artifacts, the
# provider config, gateway credentials and the access token are kept in /data/.eta.
VOLUME /data
USER bun
ENV HOME=/data \
    ETA_DATA_DIR=/data/.eta \
    ETA_HOST_BRAND=tavren \
    ETA_RELEASES_URL=Atingaii/tavren
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD curl -fsS http://127.0.0.1:8787/up || exit 1

# Listening beyond loopback turns the token gate on; the token is created in the data directory
# on first start (`docker exec tavren cat /data/.eta/access-token`).
ENTRYPOINT ["bun", "apps/eta/src/main.ts", "--web-dir", "/srv/web", "--host", "0.0.0.0", "--port", "8787"]
