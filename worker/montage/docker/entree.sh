#!/bin/sh
# Commandes de l'image : preparer | verifier | essai | whisper | (toute autre commande est lancée telle quelle)
set -eu
CLAUDE_VERSION="${CLAUDE_VERSION:-2.1.333}"
D=/data

base() {
  mkdir -p $D/travail $D/rushes $D/modeles $D/musique $D/broll $D/polices $D/outils $D/claude-config
  [ -f $D/config.json ] || cp /app/docker/config.docker.json $D/config.json
  # Chrome sans DNS hors de la boucle locale (ce que --setup-reel écrit sur le Mac). Pas de bac à sable de Chrome : le
  # conteneur n'a pas les droits qu'il demande ; c'est le conteneur (sans droits, sans secrets) qui isole.
  cat > $D/travail/chrome-offline.sh <<'C'
#!/bin/sh
exec /usr/bin/chromium-headless-shell --no-sandbox --disable-dev-shm-usage --host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1" "$@"
C
  chmod 755 $D/travail/chrome-offline.sh
}

gsap() {
  V="$(node -e 'import("/app/lib/reel/vocab.mjs").then((v)=>console.log(v.GSAP.version))')"
  if [ ! -f $D/outils/gsap/package/dist/gsap.min.js ] || [ "$(cat $D/outils/gsap/version 2>/dev/null || true)" != "$V" ]; then
    echo "installation de gsap@$V…"
    mkdir -p $D/outils/gsap && cd $D/outils/gsap
    T="$(npm pack "gsap@$V" --silent | tail -1)" && tar -xzf "$T" && rm -f "$T" && echo "$V" > version
    cd /app
  fi
}

claude_code() {
  P=$D/outils/claude
  if [ ! -x $P/node_modules/.bin/claude ] || [ "$(cat $P/version 2>/dev/null || true)" != "$CLAUDE_VERSION" ]; then
    echo "installation de Claude Code $CLAUDE_VERSION…"
    mkdir -p $P && npm install --prefix $P --no-audit --no-fund --silent "@anthropic-ai/claude-code@$CLAUDE_VERSION" && echo "$CLAUDE_VERSION" > $P/version
  fi
}

memoire() {
  for f in /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory/memory.max_usage_in_bytes; do
    if [ -r $f ]; then echo "mémoire maximale du conteneur : $(($(cat $f) / 1048576)) Mo (cache disque compris)"; return; fi
  done
}

base
case "${1:-verifier}" in
  preparer) gsap; claude_code; node montage.mjs --setup; echo "prêt. Lance « verifier »." ;;
  verifier) gsap; exec node montage.mjs --check ;;
  # Rendus d'essai : ni Claude, ni Metricove, ni publication.
  essai)
    gsap
    code=0
    for f in ${2:-smoke-3s signature-livrematch score-60s}; do
      echo "== $f"; t=$(date +%s)
      node test/reel-render.mjs "test/fixtures/reel/$f.json" "$D/travail/essai/$f" || code=1
      echo "== $f : $(($(date +%s) - t)) s"
    done
    memoire
    exit $code ;;
  whisper) node montage.mjs --setup ;;
  travailler) gsap; claude_code; exec node montage.mjs ;;
  *) exec "$@" ;;
esac
