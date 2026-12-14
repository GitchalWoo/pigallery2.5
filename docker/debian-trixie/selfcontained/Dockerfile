#-----------------BUILDER-----------------
#-----------------------------------------
FROM node:26-trixie AS builder

RUN npm install --global npm@11.20.0
# LABEL maintainer="Patrik J. Braun"

ENV SHARP_FORCE_GLOBAL_LIBVIPS=1 \
    PKG_CONFIG_PATH=/usr/local/lib/pkgconfig \
    LD_LIBRARY_PATH=/usr/local/lib

# inspired by: https://dev.to/ilyasa1211/converting-heic-image-extension-in-nodejs-with-the-sharp-library-39mg
# also see: https://github.com/bpatrik/pigallery2/issues/965

# Install build and vips dependencies
RUN apt-get update && apt-get install -y --no-install-recommends curl python3 git build-essential pkg-config \
  libvips-dev libheif-dev libjxl-dev libmagickwand-dev libraw-dev meson ninja-build && \
  rm -rf /var/lib/apt/lists/*

COPY docker/build-libvips.sh /tmp/build-libvips.sh
RUN sh /tmp/build-libvips.sh && rm /tmp/build-libvips.sh
WORKDIR /build
COPY package*.json ./
RUN npm ci
COPY . /build
RUN npm run create-release -- --skip-opt-packages=ffmpeg-static,ffprobe-static --force-opt-packages --skip-zip
WORKDIR /build/release
RUN npm ci --omit=dev && \
    npm install --no-package-lock --no-save node-addon-api@8.9.2 node-gyp@13.2.0 && \
    npm run build --prefix node_modules/sharp && \
    npm prune --omit=dev && \
    npm cache clean --force && \
    mkdir -p /build/release/data/config \
             /build/release/data/db \
             /build/release/data/images \
             /build/release/data/tmp

#-----------------MAIN--------------------
#-----------------------------------------
FROM node:26-trixie-slim AS main
WORKDIR /app
ENV NODE_ENV=production \
    LD_LIBRARY_PATH=/usr/local/lib \
    # overrides only the default value of the settings (the actualy value can be overwritten through config.json)
    default-Database-dbFolder=/app/data/db \
    default-Media-folder=/app/data/images \
    default-Media-tempFolder=/app/data/tmp \
    default-Extensions-folder=/app/data/config/extensions \
    # flagging dockerized environemnt
    PI_DOCKER=true

EXPOSE 80
ARG TARGETARCH
ARG SOURCE_COMMIT=unknown
LABEL org.opencontainers.image.source="https://github.com/GitchalWoo/pigallery2.5" \
  org.opencontainers.image.revision="${SOURCE_COMMIT}"
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates wget ffmpeg libvips42 libjxl0.11 libraw23t64 \
    && if [ "$TARGETARCH" = "amd64" ]; then \
        echo "Building for amd64, adding intel-media-va-driver" && \
        apt-get install -y --no-install-recommends intel-media-va-driver; \
    fi \
    && apt-get clean -q -y \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder /build/release /app
COPY --from=builder /usr/local/lib /usr/local/lib

# Run build time diagnostics and verify build-only tooling was pruned from the runtime image
RUN node -e 'const fs = require("node:fs"); if (fs.existsSync("/app/node_modules/node-gyp")) { console.error("Unexpected build tool in runtime image: node-gyp"); process.exit(1); } if (!fs.existsSync("/app/dist/en/browser-compatibility.js")) { console.error("Missing browser-compatibility.js in runtime image"); process.exit(1); }' && \
    node --expose-gc ./src/backend/index --run-diagnostics --config-path=/app/diagnostics-config.json --Server-Log-level=silly
HEALTHCHECK --interval=40s --timeout=30s --retries=3 --start-period=60s \
  CMD ["sh", "-c", "wget --quiet --tries=1 --no-check-certificate --spider http://127.0.0.1:80/heartbeat || exit 1"]

# after a extensive job (like video converting), pigallery calls gc, to clean up everthing as fast as possible
# Exec form entrypoint is need otherwise (using shell form) ENV variables are not properly passed down to the app
ENTRYPOINT ["node", "--expose-gc", "./src/backend/index","--config-path=/app/data/config/config.json"]
