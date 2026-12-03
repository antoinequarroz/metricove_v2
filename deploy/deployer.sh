#!/usr/bin/env bash
# Déployer Metricove sur le VPS en une commande, sans construire d'image sur le serveur (METRI-62).
# GitHub Actions construit les images à chaque fusion dans main et les pousse dans ghcr.io ;
# ce script les tire, sauvegarde la base, redémarre et vérifie que le site répond.
#
#   deploy/deployer.sh                   site : dernière image de main
#   deploy/deployer.sh site <tag>        site : une image précise (sha du commit)
#   deploy/deployer.sh worker [tag]      worker cloud de montage
#   deploy/deployer.sh tout              site puis worker
#   deploy/deployer.sh rollback [site|worker] [--avec-base]
#                                        revient à l'image d'avant ; --avec-base remet aussi la base sauvegardée
#   deploy/deployer.sh redemarrer [site|worker]
#                                        recrée le conteneur avec la même image, pour relire un .env modifié
#   deploy/deployer.sh etat              images en service et derniers déploiements
#
# Depuis le Mac : ssh antoine-vps metricove-v2/deploy/deployer.sh
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
REGISTRE="${METRICOVE_REGISTRE:-ghcr.io/antoinequarroz}"
URL="${METRICOVE_URL:-https://metricove.postmelo.ch}"
JOURNAL="${METRICOVE_JOURNAL:-$HOME/.metricove-deploiements.log}"
GARDER_SAUVEGARDES="${METRICOVE_GARDER_SAUVEGARDES:-10}"
ATTENTE="${METRICOVE_ATTENTE:-180}"
# Pour les essais seulement : 1 = utiliser l'image déjà présente sous le nom du registre, sans la tirer.
SANS_PULL="${METRICOVE_SANS_PULL:-0}"

say() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
die() { say "ERREUR : $*" >&2; exit 1; }

# Un service = image du registre, nom local (celui des fichiers compose), conteneur, projet et fichier compose.
service() {
  case "$1" in
    site)   S_IMAGE="$REGISTRE/metricove-v2";     S_LOCAL=metricove-v2;     S_CONT=metricove-v2;     S_PROJET=metricove-v2;     S_COMPOSE="${METRICOVE_COMPOSE_SITE:-$DIR/compose.social.yml}"; S_SERVICE=metricove ;;
    worker) S_IMAGE="$REGISTRE/metricove-worker"; S_LOCAL=metricove-worker; S_CONT=metricove-worker; S_PROJET=metricove-worker; S_COMPOSE="${METRICOVE_COMPOSE_WORKER:-$DIR/compose.worker.yml}"; S_SERVICE=worker ;;
    *) die "service inconnu : $1 (site ou worker)" ;;
  esac
  [ -f "$S_COMPOSE" ] || die "fichier compose introuvable : $S_COMPOSE"
}

compose() { docker compose -p "$S_PROJET" -f "$S_COMPOSE" "$@"; }
image_du_conteneur() { docker inspect -f '{{.Image}}' "$S_CONT" 2>/dev/null || true; }
image_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true; }
court() { local x="${1#sha256:}"; printf '%s' "${x:0:12}"; }
journal() { printf '%s\t%s\n' "$(date '+%F %T')" "$*" >> "$JOURNAL"; }

# Volume monté sur /data du conteneur (la base et les médias).
volume_data() { docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$S_CONT"; }

# Sauvegarde à chaud de la base SQLite (API backup de better-sqlite3 : cohérente même pendant une écriture).
sauvegarder_base() {
  local nom="metricove-$(date +%Y%m%d-%H%M%S).db"
  docker exec "$S_CONT" node -e '
    const D = require("better-sqlite3"), fs = require("fs");
    fs.mkdirSync("/data/sauvegardes", { recursive: true });
    new D("/data/metricove.db", { readonly: true }).backup(process.argv[1]).then(() => process.exit(0), e => { console.error(e.message); process.exit(1) });
  ' "/data/sauvegardes/$nom" >&2 || return 1
  # Seulement les plus récentes.
  docker exec "$S_CONT" sh -c "ls -1t /data/sauvegardes/metricove-*.db | tail -n +$((GARDER_SAUVEGARDES + 1)) | xargs -r rm -f" >&2
  printf '%s' "$nom"
}

# Remet une sauvegarde à la place de la base, conteneur arrêté.
restaurer_base() {
  local nom="$1" vol="$2" img="$3"
  say "base : retour à la sauvegarde $nom"
  compose stop "$S_SERVICE" >/dev/null
  docker run --rm --user 1001:1001 --entrypoint sh -v "$vol:/data" "$img" -c \
    "test -s /data/sauvegardes/$nom && cp /data/metricove.db /data/sauvegardes/avant-retour-\$(date +%Y%m%d-%H%M%S).db && cp /data/sauvegardes/$nom /data/metricove.db && rm -f /data/metricove.db-wal /data/metricove.db-shm"
}

# Le site est-il en bonne santé ? (HEALTHCHECK de l'image, puis la vraie adresse)
verifier_site() {
  local t=0 etat
  while [ $t -lt "$ATTENTE" ]; do
    etat="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$S_CONT" 2>/dev/null || echo absent)"
    case "$etat" in
      healthy) break ;;
      unhealthy|exited|dead|absent) say "conteneur : $etat"; return 1 ;;
    esac
    sleep 5; t=$((t + 5))
  done
  [ "$etat" = healthy ] || { say "conteneur pas prêt après $ATTENTE s ($etat)"; return 1; }
  if [ -n "$URL" ]; then
    local code
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$URL/login" || echo 000)"
    [ "$code" = 200 ] || { say "$URL/login répond $code"; return 1; }
    say "$URL répond 200"
  fi
}

# Le worker n'a pas de page : il doit tourner depuis 30 s sans redémarrer.
verifier_worker() {
  sleep 30
  local etat redem
  etat="$(docker inspect -f '{{.State.Status}}' "$S_CONT" 2>/dev/null || echo absent)"
  redem="$(docker inspect -f '{{.RestartCount}}' "$S_CONT" 2>/dev/null || echo 0)"
  [ "$etat" = running ] && [ "$redem" = 0 ] || { say "worker : $etat, $redem redémarrage(s)"; docker logs --tail 20 "$S_CONT" 2>&1 | sed 's/^/  /'; return 1; }
  say "worker en marche"
}

verifier() { if [ "$1" = site ]; then verifier_site; else verifier_worker; fi; }

deployer() {
  local nom="$1" tag="${2:-latest}"
  service "$nom"
  local cible="$S_IMAGE:$tag"
  if [ "$SANS_PULL" = 1 ]; then say "$nom : $cible (image locale, sans pull)"
  else
    say "$nom : téléchargement de $cible"
    docker pull -q "$cible" >/dev/null || die "impossible de tirer $cible. Image privée ? Connexion unique depuis le Mac :
  gh auth refresh -s read:packages && gh auth token | ssh antoine-vps docker login ghcr.io -u antoinequarroz --password-stdin"
  fi
  local neuve ancienne
  neuve="$(image_id "$cible")"; [ -n "$neuve" ] || die "image $cible introuvable"
  ancienne="$(image_du_conteneur)"
  if [ "$neuve" = "$ancienne" ]; then say "$nom : déjà à jour ($(court "$neuve"))"; return 0; fi

  local sauvegarde=- prec_avant
  prec_avant="$(image_id "$S_LOCAL:precedent")"
  if [ -n "$ancienne" ]; then
    docker tag "$ancienne" "$S_LOCAL:precedent"
    if [ "$nom" = site ]; then
      sauvegarde="$(sauvegarder_base)" || die "sauvegarde de la base ratée : rien n'a été changé"
      say "base sauvegardée : /data/sauvegardes/$sauvegarde"
    fi
  fi

  say "$nom : $(court "$ancienne") → $(court "$neuve")"
  docker tag "$cible" "$S_LOCAL:latest"
  compose up -d --no-build --pull never "$S_SERVICE"
  if verifier "$nom"; then
    journal "$nom	ok	$(court "$ancienne")	$(court "$neuve")	$tag	$sauvegarde"
    say "✔ $nom déployé ($tag)"
    return 0
  fi

  journal "$nom	echec	$(court "$ancienne")	$(court "$neuve")	$tag	$sauvegarde"
  [ -n "$ancienne" ] || die "$nom ne démarre pas, et aucune image précédente pour revenir en arrière"
  say "✘ la nouvelle version ne répond pas : retour automatique à $(court "$ancienne")"
  docker tag "$neuve" "$S_LOCAL:annule"
  docker tag "$ancienne" "$S_LOCAL:latest"
  [ -z "$prec_avant" ] || docker tag "$prec_avant" "$S_LOCAL:precedent"
  # La nouvelle version a pu migrer la base : on remet la sauvegarde faite il y a quelques secondes.
  [ "$sauvegarde" = - ] || restaurer_base "$sauvegarde" "$(volume_data)" "$ancienne"
  compose up -d --no-build --pull never "$S_SERVICE"
  verifier "$nom" || die "même l'ancienne version ne répond pas : à regarder à la main (docker logs $S_CONT)"
  journal "$nom	retour-auto	$(court "$neuve")	$(court "$ancienne")	-	$sauvegarde"
  die "déploiement annulé, l'ancienne version tourne de nouveau"
}

rollback() {
  local nom="${1:-site}" avec_base="${2:-}"
  service "$nom"
  local prec actuelle
  prec="$(image_id "$S_LOCAL:precedent")"; [ -n "$prec" ] || die "pas d'image $S_LOCAL:precedent"
  actuelle="$(image_du_conteneur)"
  [ "$prec" != "$actuelle" ] || die "l'image précédente est déjà celle en service"
  local sauvegarde=-
  if [ "$avec_base" = --avec-base ]; then
    [ "$nom" = site ] || die "--avec-base ne concerne que le site"
    # La sauvegarde faite juste avant le déploiement de l'image actuelle.
    sauvegarde="$(awk -F'\t' -v n="$nom" -v i="$(court "$actuelle")" '$2 == n && $3 == "ok" && $5 == i { s = $7 } END { print s }' "$JOURNAL" 2>/dev/null)"
    [ -n "$sauvegarde" ] && [ "$sauvegarde" != - ] || die "aucune sauvegarde liée au déploiement de $(court "$actuelle") dans $JOURNAL"
  fi
  say "$nom : retour $(court "$actuelle") → $(court "$prec")"
  docker tag "$actuelle" "$S_LOCAL:annule"
  docker tag "$prec" "$S_LOCAL:latest"
  docker tag "$actuelle" "$S_LOCAL:precedent"
  [ "$sauvegarde" = - ] || restaurer_base "$sauvegarde" "$(volume_data)" "$prec"
  compose up -d --no-build --pull never "$S_SERVICE"
  verifier "$nom" || die "l'image précédente ne répond pas non plus (docker logs $S_CONT)"
  journal "$nom	rollback	$(court "$actuelle")	$(court "$prec")	-	$sauvegarde"
  say "✔ $nom revenu à $(court "$prec")$([ "$sauvegarde" = - ] || echo ", base $sauvegarde")"
}

# Même image, conteneur recréé : relit le .env (env_file) sans rien télécharger. Le site est sauvegardé avant, comme
# pour un déploiement, et vérifié après ; pas de retour automatique (l'image n'a pas changé, c'est le réglage qu'il faut revoir).
redemarrer() {
  local nom="${1:-worker}" sauvegarde=-
  service "$nom"
  local img; img="$(image_du_conteneur)"
  [ -n "$img" ] || die "$S_CONT ne tourne pas : lance d'abord deploy/deployer.sh $nom"
  if [ "$nom" = site ]; then
    sauvegarde="$(sauvegarder_base)" || die "sauvegarde de la base ratée : rien n'a été changé"
    say "base sauvegardée : /data/sauvegardes/$sauvegarde"
  fi
  say "$nom : redémarrage avec la même image ($(court "$img"))"
  compose up -d --force-recreate --no-build --pull never "$S_SERVICE"
  if verifier "$nom"; then
    journal "$nom	redemarrage	$(court "$img")	$(court "$img")	-	$sauvegarde"
    say "✔ $nom redémarré"
  else
    journal "$nom	redemarrage-echec	$(court "$img")	$(court "$img")	-	$sauvegarde"
    die "$nom ne repart pas après le redémarrage : regarde son .env et docker logs $S_CONT"
  fi
}

etat() {
  for nom in site worker; do
    service "$nom"
    printf '%-7s en service %s · précédente %s · %s\n' "$nom" "$(court "$(image_du_conteneur)")" "$(court "$(image_id "$S_LOCAL:precedent")")" \
      "$(docker inspect -f '{{.State.Status}}{{if .State.Health}} ({{.State.Health.Status}}){{end}}' "$S_CONT" 2>/dev/null | tr -d '\n' || true)"
  done
  if [ -s "$JOURNAL" ]; then echo; echo "derniers déploiements :"; tail -n 8 "$JOURNAL" | sed 's/^/  /'; fi
}

# Les fichiers compose suivent le dépôt (compose.social.yml, propre au VPS, n'est pas suivi : git ne le touche pas).
mettre_a_jour_depot() {
  [ "${METRICOVE_SANS_GIT:-0}" = 1 ] && return 0
  git -C "$DIR/.." pull -q --ff-only 2>/dev/null && say "dépôt à jour ($(git -C "$DIR/.." log -1 --format=%h))" || say "⚠ git pull impossible, je continue avec les fichiers actuels"
}

# Un seul déploiement à la fois.
if command -v flock >/dev/null; then
  exec 9>"${TMPDIR:-/tmp}/metricove-deployer.lock"
  flock -n 9 || die "un autre déploiement est en cours"
fi

CMD="${1:-site}"
case "$CMD" in
  site|worker) mettre_a_jour_depot; deployer "$CMD" "${2:-latest}" ;;
  tout) mettre_a_jour_depot; deployer site latest; deployer worker latest ;;
  rollback) rollback "${2:-site}" "${3:-}" ;;
  redemarrer) mettre_a_jour_depot; redemarrer "${2:-worker}" ;;
  etat) etat ;;
  -h|--help|aide) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "commande inconnue : $CMD (deploy/deployer.sh aide)" ;;
esac
