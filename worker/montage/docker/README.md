# Le worker de montage dans Docker (METRI-65)

Image Linux du worker : Chromium, ffmpeg, HyperFrames, whisper.cpp, détection des visages (YuNet). Elle rend les mêmes
vidéos que le Mac. **Elle ne réclame pas encore de tâches** : la commande `travailler` refuse de démarrer tant que la file
commune (METRI-66) n'existe pas. Un second worker effacerait la liste des rushes du Mac sur le site.

## Construire

```bash
docker build -f worker/montage/docker/Dockerfile -t metricove-worker worker/montage
```

GitHub la construit aussi (workflow « Image du worker ») et fait les rendus d'essai sur chaque PR qui touche au worker.
Sur `main`, l'image finie est l'artefact `metricove-worker-image`.

## Essayer (ni Claude, ni Metricove, ni publication)

```bash
docker run --rm --memory 3g --memory-swap 3g --cpus 2 --cap-drop ALL --security-opt no-new-privileges metricove-worker essai
```

Trois rendus, leur durée, puis la mémoire maximale du conteneur. Internet sert à télécharger GSAP et les polices.

## Commandes

| Commande | Effet |
|---|---|
| `verifier` (défaut) | `montage.mjs --check` |
| `essai [fixture]` | rendus d'essai |
| `preparer` | installe GSAP, Claude Code et le modèle Whisper (1,6 Go) dans `/data` |
| `travailler` | la boucle du worker : refusée jusqu'à METRI-66 |

Monte un volume sur `/data` pour garder les outils, les polices, les caches et `config.json`. GSAP et Claude Code ne sont
pas dans l'image : ils s'installent à la première utilisation, depuis npm.

## Connexion de Claude

`MONTAGE_CLAUDE_AUTH` (ou `claude.auth` dans `config.json`) :

- `account` (défaut de l'image) : ton abonnement. Lance `claude setup-token` sur ton Mac et donne le jeton à la machine
  par un fichier : `CLAUDE_CODE_OAUTH_TOKEN_FILE=/run/secrets/claude`.
- `api-key` : une clé API, payée à l'usage : `ANTHROPIC_API_KEY_FILE=/run/secrets/anthropic`.
- `auto` (défaut sur le Mac) : rien ne change.

`claude -p` prend toujours la clé API quand elle est là. Le mode `account` la retire donc ; le mode `api-key` retire le
jeton. Dans ces deux modes, seul le binaire de Claude reçoit le secret. Ne mets jamais un jeton dans l'image, dans le
dépôt ou dans la base de Metricove. Le jeton de Metricove se donne de même : fichier `/run/secrets/metricove` avec une
ligne `API_TOKEN=…`.

## Sécurité

Chromium tourne avec `--no-sandbox` (le conteneur n'a pas les droits que son bac à sable demande). L'isolation vient du
conteneur : utilisateur sans privilèges, aucune capacité, aucun secret dans l'environnement des rendus, DNS coupé pour
Chromium. Garde `--cap-drop ALL` et `--security-opt no-new-privileges`.
