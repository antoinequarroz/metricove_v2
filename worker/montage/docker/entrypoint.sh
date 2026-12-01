#!/bin/sh
# Machine de rendu de Metricove : le worker de montage dans un conteneur. Tout ce qui doit durer est dans /data.
#   (sans argument)  prépare le reel vidéo la première fois, puis la boucle (MONTAGE_CLOUD_LOOP=1, voir README)
#   --check          vérifie les outils, Claude et la connexion à Metricove
#   --setup-reel     GSAP, Chrome hors ligne, deux rendus de mesure, test de Claude
#   --setup          télécharge le modèle Whisper (1,6 Go) pour les montages face caméra
#   essai            rend deux fois le reel de test, sans Claude ni Metricove, dans /data/essai
set -e
cd /app
mkdir -p /data/travail
[ -f /data/config.json ] || cp /app/docker/config.docker.json /data/config.json
export MONTAGE_CONFIG=/data/config.json
case "$1" in
  "")
    [ -f /data/outils/gsap/package/dist/gsap.min.js ] || node montage.mjs --setup-reel
    exec node montage.mjs ;;
  essai)
    shift
    [ -f /data/outils/gsap/package/dist/gsap.min.js ] || node montage.mjs --setup-reel
    rm -rf /data/essai
    exec node test/reel-render.mjs "${1:-test/fixtures/reel/signature-livrematch.json}" /data/essai --twice --keep ;;
  *)
    exec node montage.mjs "$@" ;;
esac
