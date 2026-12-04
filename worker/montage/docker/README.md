# Le worker de montage dans Docker (METRI-65)

Image Linux du worker : Chromium, ffmpeg, HyperFrames, whisper.cpp, détection des visages (YuNet). Elle rend les mêmes
vidéos que le Mac.

## Cloud d'abord, Mac en secours (METRI-66)

- Le worker cloud prend les **reels vidéo** sans musique du dossier du Mac. Depuis 0.31.0 (METRI-71), il prend aussi les
  **carrousels** et les **face cam** dont les rushes ont été envoyés à Metricove (sans B-roll ni musique des dossiers
  du Mac) : il télécharge ces rushes dans le dossier de la tâche et les efface à la fin. Le reste (légendes,
  couvertures…) va au Mac, comme avant.
- Quand le cloud est là, le Mac lui laisse ces reels. Il les prend si le cloud n'est pas vu depuis 30 s, si une demande
  attend depuis 10 min, ou si le cloud l'a commencée deux fois sans finir (mémoire, plantage).
- Une vidéo que le cloud rend en échec reste en échec : relance-la depuis le Studio.
- Le cloud n'envoie jamais d'inventaire : le site refuse sa liste de rushes, et un site d'avant METRI-66 lui répond 404.
- En mode `account` ou `api-key` sans connexion à Claude, `travailler` refuse de démarrer ; en mode `app` (défaut), la
  connexion vient de Metricove (voir plus bas). Le worker du Mac n'a rien à changer.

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

Mesuré sur le VPS le 1er décembre 2026 (4 cœurs, limites ci-dessus) : 3 s de vidéo en 67 s, 26,5 s en 553 s, 59,5 s en
630 s, 1 626 Mo au plus. C'est 5 à 9 fois plus lent que le Mac : `MONTAGE_SLOW` et `reel` (`config.docker.json`) allongent
les délais du worker, sinon un reel Signature de 60 s serait arrêté avant la fin.

## Lancer sur le VPS

`deploy/compose.worker.yml` (secrets dans `~/metricove-worker.env`, à créer à la main sur le VPS).

## Commandes

| Commande | Effet |
|---|---|
| `verifier` (défaut) | `montage.mjs --check` |
| `essai [fixture]` | rendus d'essai |
| `preparer` | installe GSAP, Claude Code et le modèle Whisper (1,6 Go) dans `/data` |
| `travailler` | la boucle : réclame les reels vidéo et les rend |

Monte un volume sur `/data` pour garder les outils, les polices, les caches et `config.json`. GSAP et Claude Code ne sont
pas dans l'image : ils s'installent à la première utilisation, depuis npm.

## Jeton de la machine et connexion de Claude (METRI-69)

Une machine neuve n'a qu'une valeur à recevoir : **son jeton**, créé dans Metricove (Réglages → IA et vidéos →
Machines de rendu → Nouvelle machine, type cloud) et donné par `METRICOVE_API_TOKEN=mcw_…` (ou une ligne `API_TOKEN=…`
du fichier `/run/secrets/metricove`). Ce jeton n'ouvre que les routes du travail d'un worker (réclamer une tâche, écrire
ses versions, envoyer ses fichiers…), jamais le reste de l'app, et se révoque d'un clic : la requête suivante est refusée.

La **connexion de Claude** se règle au même endroit (abonnement avec le jeton de `claude setup-token`, ou clé API). Elle
est chiffrée dans Metricove (AES-256-GCM ; clé `METRICOVE_SECRETS_KEY` ou `secrets.key` dans le dossier des données, jamais
dans la base) et part avec chaque tâche qui appelle Claude, vers une machine cloud qui a réclamé avec son propre jeton.
Le worker la retire de la réponse tout de suite, la garde en mémoire le temps de la tâche et ne la donne qu'au binaire de
Claude : ni disque, ni logs, ni environnement des rendus. Les clés ElevenLabs et Google ne quittent jamais le serveur
(le worker passe par `/api/audio/tts` et `/api/audio/music`). Une machine sans connexion à elle (`claude: "none"`) ne
reçoit du travail que si Metricove a une clé à lui donner : sinon la vidéo va au Mac.

`MONTAGE_CLAUDE_AUTH` (ou `claude.auth` dans `config.json`) :

- `app` (défaut de l'image depuis 0.28.0) : la connexion donnée par Metricove avec chaque tâche ; sans elle, celle de
  la machine si elle en a une (variables ou fichiers ci-dessous, ou connexion déjà faite).
- `account` (défaut de l'image avant 0.28.0) : ton abonnement. Lance `claude setup-token` sur ton Mac et donne le jeton à la machine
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
