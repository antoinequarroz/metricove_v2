# Essai grandeur nature du rendu cloud (METRI-71)

But : prouver que le Mac n'est plus nécessaire. 10 vidéos d'affilée, **Mac éteint** :
- 5 reels vidéo Signature ;
- 3 montages face cam (proposition, puis rendu final) ;
- 2 carrousels.

Le script mesure l'attente, la durée, la machine, le coût et les échecs de chaque vidéo. Il écrit un rapport
comparé au Mac. La qualité, c'est Antoine qui la note dans le rapport.

## Ce qui change avec le worker 0.31.0

Avant, le cloud ne prenait que les reels vidéo. À partir de 0.31.0, il prend aussi :
- **les carrousels** (`kind: "post"`) : Claude seulement, rien à rendre ;
- **les face cam** (`kind: "montage"`) dont tous les rushes ont été envoyés à Metricove : filmés dans le Studio,
  envoyés du téléphone, ou envoyés par le script.

Le cloud ne prend jamais :
- un rush qui n'est que dans le dossier du Mac ;
- une version qui utilise du B-roll du dossier B-roll du Mac ;
- une version qui utilise une musique du dossier du Mac.

Le cloud **emprunte** les rushes : il les télécharge dans le dossier de la tâche et les efface à la fin. Il ne les
déclare pas dans l'inventaire et ne les retire pas du serveur (un `DELETE …/rushes/:id/file` du cloud reçoit 403).
Un échec dans le cloud renvoie la tâche au Mac une fois, comme pour les reels. Un cloud plus ancien que 0.31.0 ne
reçoit que les reels, comme avant.

## Check-list avant l'essai

Antoine fait ces étapes lui-même. Claude ne touche pas au VPS.

### 1. Stockage objet (S3) — conseillé

Sans S3, l'essai marche quand même : les rushes et les vidéos passent par le disque du VPS. Avec S3, ils n'y
passent plus. C'est ce qu'on veut mesurer pour la suite.

1. Chez un fournisseur compatible S3, crée :
   - un **bucket privé**, par exemple `metricove` ;
   - une **clé d'accès limitée à ce bucket**.

   Exemples de fournisseurs : Infomaniak Object Storage ou Exoscale SOS (en Suisse), Cloudflare R2.
2. Sur le VPS, ajoute ces lignes dans le `.env` **du site** : `~/metricove-v2/.env`, pas `~/metricove-worker.env`, car
   le worker ne reçoit que des liens signés. Tape les valeurs toi-même, jamais dans un chat :
   ```
   S3_ENDPOINT=https://…        # l'adresse S3 donnée par le fournisseur (https obligatoire)
   S3_REGION=…                  # la région du fournisseur ; laissée vide : us-east-1
   S3_BUCKET=metricove
   S3_ACCESS_KEY_ID=…
   S3_SECRET_ACCESS_KEY=…
   S3_PREFIX=prod/              # facultatif : un sous-dossier dans le bucket
   S3_PATH_STYLE=1              # 0 seulement si le fournisseur exige l'adresse bucket.domaine
   ```
   Les quatre lignes `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` et `S3_SECRET_ACCESS_KEY` sont obligatoires. S'il
   en manque une, le stockage reste éteint, sans erreur.
3. Lance `./deploy/deployer.sh site`. Le journal du site doit afficher « [stockage] stockage objet actif » :
   `docker logs metricove-v2 2>&1 | grep stockage`.
4. Ne retire plus jamais ces variables une fois des fichiers envoyés : le serveur ne saurait plus les lire.

### 2. Le worker cloud en 0.31.0

1. Fusionne la PR de METRI-71, puis attends la fin des deux images sur GitHub : « image » et « Image du worker ».
2. Lance `./deploy/deployer.sh tout`, ou bien `site` puis `worker`.
3. Dans Réglages → IA et vidéos → Machines de rendu, le cloud doit être en ligne en 0.31.0. La connexion de Claude doit
   être enregistrée, et le bloc « État de Claude » ne doit montrer aucun refus.

4. Les face cam ont besoin du modèle Whisper dans le cloud (1,6 Go dans `/data`). Il est installé par la commande
   `preparer` de l'image (voir `worker/montage/docker/README.md`). S'il manque, la transcription échoue et le face cam
   repart au Mac, ce qui se verra dans le rapport.
5. Sans clé Pexels (`pexelsKey`) dans le `config.json` du cloud, ses face cam n'ont pas de B-roll Pexels. La qualité
   ne se compare alors pas tout à fait au Mac.

### 3. Le Mac éteint

- Arrête le worker du Mac : `portly stop "Metricove v2/montage"`. Ou éteins le Mac.
- Le site doit afficher le Mac hors ligne. Le script refuse de lancer l'essai tant que le Mac est là. `--mac-allume`
  force le lancement, mais la comparaison ne vaut alors plus rien.

### 4. Les trois rushes des face cam

Trois vidéos face cam de 30 s à 2 min, avec de la parole. Le script les envoie lui-même avec `--rush <fichier>`. Des
rushes déjà envoyés dans Metricove marchent aussi : `--rush-id <id>`. Un rush du dossier du Mac est refusé.

## Lancer l'essai

Sur le Mac, dans `worker/montage` :

```bash
METRICOVE_URL=https://metricove.postmelo.ch METRICOVE_TOKEN_FILE=~/chemin/vers/le-fichier-du-jeton \
  node essai-cloud.mjs --rush ~/Movies/prise1.mov --rush ~/Movies/prise2.mov --rush ~/Movies/prise3.mov --project <id>
```

- Le jeton est l'`API_TOKEN` de Metricove, dans un fichier qui ne contient que lui. Ce n'est pas un jeton de machine
  `mcw_…`, qui ne crée pas de tâches. Il n'est jamais affiché.
- **Sans `--go`, rien n'est créé** : le script vérifie le cloud, sa version, le Mac, les clés de voix et les rushes,
  puis dit ce qu'il reste à régler.
- Ajoute `--go` pour lancer l'essai pour de vrai. Les rushes sont envoyés, puis les 10 tâches sont créées d'affilée et
  suivies toutes les 20 s. Chaque face cam proposé est validé tout de suite, pour mesurer aussi son rendu final.
- Délai maximal : 5 h (`--minutes`). Le rapport est écrit dans le dossier courant (`--out`), mis à jour en continu :
  `essai-cloud-AAAAMMJJ-HHMM.md` et `.json`.
- Les reels prennent la musique composée (`track: "gen"`) quand une clé ElevenLabs ou Google est là. Sinon, ils
  n'ont pas de musique.
- `--plan plan.json` remplace le plan par défaut. C'est une liste de `{ "type": "reel", "request", "seconds" }`,
  `{ "type": "facecam" }` ou `{ "type": "carrousel", "idea", "slides" }`.

## Lire le rapport

- **Par vidéo** :
  - la machine (cloud, ou Mac après un échec du cloud) ;
  - l'attente avant d'être prise ;
  - la durée ;
  - le résultat ;
  - le coût en francs, aux tarifs de Réglages → Coûts ;
  - le prix de Claude à l'API (compris dans l'abonnement).
- **« N sur 10 faites par le cloud sans aide »** : le critère principal.
- **Comparaison avec le Mac** : le temps de machine médian du cloud, face à celui des tâches finies sur le Mac
  seulement dans l'historique de Metricove.
- **Qualité** : une ligne par vidéo à noter de 1 à 5. Antoine la remplit après avoir regardé les vidéos dans le Studio.

Le ticket est terminé quand :
- les 10 vidéos sortent ;
- Antoine valide la qualité ;
- l'autopilote LivreMatch (METRI-3) tourne la nuit sur le cloud.

## Tests

- `node --test worker/montage/test/essai-cloud.test.mjs worker/montage/test/cloud-rushes.test.mjs`
- La file Mac et cloud contre un site local : `worker/montage/test/cloud-queue.mjs`. Ses vérifications 17 à 23
  couvrent les carrousels et les face cam.
