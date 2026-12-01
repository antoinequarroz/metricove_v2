# syntax=docker/dockerfile:1
# Machine de rendu de Metricove (METRI-65) : le worker de montage du Mac, pour Linux x86_64.
# Construit par GitHub Actions (.github/workflows/render-image.yml), jamais sur le VPS (sa mémoire n'y suffit pas).

# whisper.cpp, compilé pour tout processeur x86_64 (pas seulement celui de la machine qui construit).
FROM debian:bookworm-slim AS whisper
ARG WHISPER_VERSION=v1.7.6
RUN apt-get update && apt-get install -y --no-install-recommends git cmake make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch "$WHISPER_VERSION" https://github.com/ggml-org/whisper.cpp /src \
 && cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON \
 && cmake --build /build -j"$(nproc)" --target whisper-cli \
 && cp /build/bin/whisper-cli /usr/local/bin/whisper-cli

FROM node:22-bookworm-slim
ARG CLAUDE_CODE_VERSION=2.1.285
ARG HYPERFRAMES=hyperframes@0.8.137
# ffmpeg, OpenCV (visages, à la place de Vision du Mac), polices, et les bibliothèques du Chrome sans tête de HyperFrames.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates tini procps ffmpeg python3 python3-opencv opencv-data yt-dlp \
      fonts-dejavu-core fonts-liberation fonts-noto-core fonts-noto-color-emoji fonts-inter \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libdbus-1-3 libxkbcommon0 libxcomposite1 \
      libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 libx11-xcb1 libxcb1 libxext6 libxshmfence1 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /usr/local/bin/whisper-cli /usr/local/bin/whisper-cli
RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && npm cache clean --force

# Un utilisateur sans droits : Claude Code refuse certains modes en root, et le rendu n'en a pas besoin.
RUN groupadd -g 1001 worker && useradd -u 1001 -g worker -m -d /home/worker worker && mkdir -p /data /app && chown worker:worker /data /app
USER worker
ENV HOME=/home/worker \
    MONTAGE_WORKER_NAME=cloud \
    MONTAGE_ENCODER=libx264 \
    HYPERFRAMES_NO_TELEMETRY=1 DO_NOT_TRACK=1 DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
# HyperFrames et son Chrome dans l'image : le premier rendu n'a rien à télécharger.
RUN npx --yes "$HYPERFRAMES" browser ensure && npx --yes "$HYPERFRAMES" browser path

WORKDIR /app
COPY --chown=worker:worker . /app
VOLUME /data
ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker/entrypoint.sh"]
