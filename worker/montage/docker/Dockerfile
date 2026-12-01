# syntax=docker/dockerfile:1
# Le worker de montage hors du Mac (METRI-65). Contexte : worker/montage. Voir docker/README.md.
# Aucun secret ni outil sous licence restreinte dans l'image : Claude Code et GSAP sont installés au premier démarrage,
# dans le volume /data (commande « preparer »).

FROM debian:bookworm-slim AS whisper
ARG WHISPER_VERSION=v1.9.6
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates cmake make g++ && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch ${WHISPER_VERSION} https://github.com/ggml-org/whisper.cpp /src
# GGML_NATIVE=OFF : l'image ne dépend pas du processeur de la machine qui la construit.
RUN cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
 && cmake --build /build -j 4 --target whisper-cli && cp /build/bin/whisper-cli /whisper-cli

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl ffmpeg procps tini tzdata chromium-headless-shell fonts-inter fonts-noto-color-emoji fonts-liberation python3 python3-venv \
 && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /whisper-cli /usr/local/bin/whisper-cli
RUN python3 -m venv /opt/py && /opt/py/bin/pip install --no-cache-dir "opencv-python-headless==4.12.0.88" \
 && mkdir -p /opt/modeles \
 && curl -fsSL -o /opt/modeles/yunet.onnx https://media.githubusercontent.com/media/opencv/opencv_zoo/47534e27c9851bb1128ccc0102f1145e27f23f98/models/face_detection_yunet/face_detection_yunet_2023mar.onnx \
 && echo "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4  /opt/modeles/yunet.onnx" | sha256sum -c -
ENV TZ=Europe/Zurich NODE_ENV=production MONTAGE_CLOUD=1 MONTAGE_CONFIG=/data/config.json MONTAGE_PYTHON=/opt/py/bin/python3 \
    YUNET_MODEL=/opt/modeles/yunet.onnx MONTAGE_CLAUDE_AUTH=account MONTAGE_SLOW=3 CLAUDE_CONFIG_DIR=/data/claude-config DISABLE_AUTOUPDATER=1 \
    PATH=/data/outils/claude/node_modules/.bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
RUN mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --chown=root:root . .
USER node
# HyperFrames (Apache-2.0), à la version épinglée du worker, dans le cache de npx : aucun téléchargement au rendu.
RUN HF="$(node -e 'import("/app/lib/reel/vocab.mjs").then((v)=>console.log(v.HF_PACKAGE))')" && npx --yes "$HF" --version
VOLUME /data
ENTRYPOINT ["tini", "--", "/app/docker/entree.sh"]
CMD ["verifier"]
