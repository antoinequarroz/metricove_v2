# Mettre Metricove en ligne sur le VPS

À la fin de ce guide, tu auras :

- **https://metricove.postmelo.ch** : le calendrier, protégé par un mot de passe ;
- **https://postiz.antoinequarroz.ch** : Postiz, qui publie sur tes réseaux.

Il faut compter environ 45 minutes, dont la plus grande partie pour créer les applications développeur des réseaux sociaux (étape 2).

---

## 0. Prérequis

- Le VPS sous Ubuntu 22.04 ou 24.04, avec **au moins 2 Go de RAM** (c'est ce que Postiz demande).
- Docker et le plugin compose. Pour vérifier : `docker compose version`. S'il manque :
  ```bash
  curl -fsSL https://get.docker.com | sh
  ```
- Les ports **80 et 443 libres**. Si un nginx ou un Traefik tourne déjà (par exemple pour Hermes), passe à l'annexe A à l'étape 3.

## 1. DNS

Chez ton registraire, crée deux enregistrements **A** qui pointent vers l'IP du VPS :

| Nom | Type | Valeur |
| --- | --- | --- |
| `metricove` | A | IP du VPS |
| `postiz` | A | IP du VPS |

Pour vérifier : `dig +short metricove.postmelo.ch` doit renvoyer l'IP.

## 2. Installer Postiz et connecter les réseaux

Tout est expliqué dans [POSTIZ.md](POSTIZ.md) : Postiz Cloud ou Postiz sur ton propre serveur, avec les apps développeur réseau par réseau.

## 3. Installer Metricove

```bash
git clone https://github.com/antoinequarroz/metricove_v2 ~/metricove
cd ~/metricove
cp .env.example .env
nano .env
```

Remplis :

```env
APP_PASSWORD=<ton mot de passe>
API_TOKEN=<openssl rand -hex 32>
PUBLISHER=postiz
POSTIZ_URL=https://postiz.antoinequarroz.ch/api/public/v1
POSTIZ_API_KEY=<la clé copiée dans Postiz>
SEED_DEMO=false
```

Puis :

```bash
cd deploy
cp .env.example .env      # domaines et dossier des vidéos, à ajuster si besoin
mkdir -p /home/antoine/metricove-inbox
docker compose up -d --build
```

Caddy obtient les certificats HTTPS tout seul, en moins d'une minute.

## 4. Vérifier que tout marche

1. Ouvre https://metricove.postmelo.ch et connecte-toi.
2. Va dans **Comptes**, puis clique sur **Synchroniser** : tes comptes Postiz apparaissent.
3. Crée un post de test sur X, puis clique sur **Publier maintenant**.
4. Au bout de quelques secondes, le post passe en « Publié ». S'il passe en « Échec », ouvre-le pour lire le message d'erreur.

Si la synchronisation échoue, teste l'API de Postiz directement :

```bash
curl -H "Authorization: <clé>" https://postiz.antoinequarroz.ch/api/public/v1/integrations
```

Si tu obtiens une 404, essaie sans `/api` (`https://postiz.antoinequarroz.ch/public/v1/integrations`), puis corrige `POSTIZ_URL`.

## Mettre à jour (une commande, sans build sur le VPS)

À chaque fusion dans `main`, GitHub Actions construit les images et les pousse dans ghcr.io :
`ghcr.io/antoinequarroz/metricove-v2` (site) et `ghcr.io/antoinequarroz/metricove-worker` (worker cloud), avec les
étiquettes `latest` et le sha du commit. Le VPS ne construit plus rien : il tire l'image.

Depuis le Mac :

```bash
ssh antoine-vps metricove-v2/deploy/deployer.sh
```

Le script met le dépôt à jour (`git pull`), tire `latest` et sauvegarde la base à chaud dans
`/data/sauvegardes/` (il garde les 10 dernières). Ensuite, il redémarre le site et attend que le conteneur soit
`healthy` puis que `https://metricove.postmelo.ch/login` réponde 200. **Si la nouvelle version ne répond pas, il revient
tout seul à l'ancienne image et remet la base sauvegardée quelques secondes plus tôt.**

| Commande | Effet |
|---|---|
| `deployer.sh` ou `deployer.sh site` | site, dernière image de `main` |
| `deployer.sh site <sha>` | site, une image précise |
| `deployer.sh worker` | worker cloud de montage (redémarré seulement si l'image a changé) |
| `deployer.sh tout` | site puis worker |
| `deployer.sh rollback` | site : retour à l'image d'avant (la base reste telle quelle) |
| `deployer.sh rollback site --avec-base` | idem, et remet la base sauvegardée avant le dernier déploiement |
| `deployer.sh rollback worker` | worker : retour à l'image d'avant |
| `deployer.sh redemarrer worker` | recrée le worker avec la même image, pour qu'il relise `~/metricove-worker.env` |
| `deployer.sh redemarrer site` | idem pour le site (relit `.env`), base sauvegardée avant |
| `deployer.sh etat` | images en service, image précédente, derniers déploiements |

Journal : `~/.metricove-deploiements.log`. Un seul déploiement à la fois (verrou `flock`).

**Une seule fois, si ghcr.io refuse le téléchargement** (paquet privé) : soit tu rends les paquets publics
(GitHub → Packages → metricove-v2 et metricove-worker → Package settings → Change visibility), soit tu connectes le
VPS depuis le Mac :

```bash
gh auth refresh -s read:packages && gh auth token | ssh antoine-vps docker login ghcr.io -u antoinequarroz --password-stdin
```

Ancienne méthode, à garder seulement en secours (build sur le VPS, qui a déjà fait geler le serveur) :
`cd ~/metricove-v2/deploy && docker compose -p metricove-v2 -f compose.social.yml up -d --build`.

## Sauvegarder

Toutes les données (base et vidéos) sont dans le volume `deploy_metricove-data` :

```bash
docker run --rm -v deploy_metricove-data:/d -v "$PWD":/b alpine tar czf /b/metricove-$(date +%F).tgz -C /d .
```

## Stockage objet des vidéos (facultatif, METRI-68)

Par défaut, les vidéos, photos et couvertures de la bibliothèque sont sur le disque du VPS (volume ci-dessus). Avec un stockage objet compatible S3, Metricove les y range et libère le disque :

1. Crée un bucket privé chez un fournisseur compatible S3, par exemple Infomaniak Object Storage ou Exoscale SOS (en Suisse), ou Cloudflare R2. Crée aussi une clé d'accès limitée à ce bucket.
2. Ajoute dans le `.env` du VPS :
   ```
   S3_ENDPOINT=https://…        # l'adresse S3 du fournisseur
   S3_REGION=…                  # facultatif (us-east-1 par défaut)
   S3_BUCKET=metricove
   S3_ACCESS_KEY_ID=…
   S3_SECRET_ACCESS_KEY=…
   S3_PREFIX=                   # facultatif, par exemple prod/
   S3_PATH_STYLE=1              # 0 seulement si le fournisseur exige bucket.adresse
   ```
3. Redéploie le site. Le journal affiche « [stockage] stockage objet actif ».

Ce qui se passe ensuite :
- Chaque nouveau fichier arrive d'abord sur le disque, comme avant. Toutes les 30 s, le serveur l'envoie au bucket (5 fichiers par passage, les plus anciens d'abord), vérifie la taille, puis l'efface du disque. Les fichiers déjà là partent de la même façon, petit à petit.
- La page, le Mac et les réseaux (treg) téléchargent alors directement depuis le bucket, par des liens signés qui expirent (1 h pour la page, 24 h pour les réseaux). Les vidéos ne passent plus par le VPS.
- Si un envoi échoue, le fichier reste sur le disque et sert depuis là. Il repart au passage suivant.
- Supprimer un média de la bibliothèque le supprime aussi du bucket.
- Les **rushes** filmés dans le Studio ou envoyés du téléphone y partent aussi en attendant le Mac, qui les télécharge depuis le bucket. Il les supprime du bucket une fois rangés.
- Le **worker** (0.30.0 et plus, cloud ou Mac) envoie ses vidéos directement au bucket, par un lien signé : elles ne passent plus par le disque du VPS. Une vidéo de la bibliothèque y reste telle quelle. Un aperçu de version est ramené sur le serveur. Si l'envoi direct échoue, le worker repasse par le serveur, comme avant.
- Le bucket doit accepter les envois du worker : rien à régler de plus chez Infomaniak, Exoscale ou R2 (pas de CORS, ce n'est pas le navigateur qui envoie).
- Ne retire pas les variables S3_* une fois des fichiers envoyés : le serveur ne saurait plus les lire.

## Paiement des clients par Stripe (facultatif, METRI-81)

Sans Stripe, tu poses la formule de chaque client à la main dans Réglages → Clients (offerte ou réglée à part), et le paiement en ligne reste fermé.

Pour l'ouvrir, ajoute dans le `.env` du site :

```
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

Puis, dans le tableau de bord Stripe :

1. Développeurs → Webhooks → Ajouter un endpoint : `https://metricove.postmelo.ch/api/billing/webhook`, avec les événements `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` et `invoice.payment_failed`. Le secret de signature (`whsec_...`) va dans `STRIPE_WEBHOOK_SECRET`.
2. Paramètres → Portail client : active-le (factures, moyen de paiement, résiliation).

Essaie d'abord avec les clés de test (`sk_test_...`) et la carte 4242 4242 4242 4242. Les produits « Metricove Publier / Créer / Studio » sont créés tout seuls au premier paiement. Les vidéos en plus du quota (si le client les permet) s'ajoutent comme lignes à sa prochaine facture, sans autre réglage.

## Machines de rendu (METRI-69)

Chaque machine qui fait les vidéos (le worker cloud du VPS, un Mac) a son propre jeton, créé dans **Réglages → IA et vidéos → Machines de rendu**. Il commence par `mcw_`, n'ouvre que les routes du travail des vidéos (jamais les réglages, les posts ni les comptes) et se révoque d'un clic. Metricove n'en garde qu'une empreinte (`DATA_DIR/worker-tokens.json`).

1. Dans Réglages, crée un jeton « cloud » et copie la ligne affichée (une seule fois).
2. Sur le VPS, `~/metricove-worker.env` ne contient plus que cette ligne : `METRICOVE_API_TOKEN=mcw_…`.
3. Dans la même section, enregistre la connexion de Claude (le jeton de `claude setup-token`, ou une clé API). Tape-la toi-même dans la page. Elle est chiffrée (AES-256-GCM) et part seulement avec les tâches qui appellent Claude, vers une machine cloud. Le worker la garde en mémoire pour cette tâche, jamais sur son disque ni dans ses journaux.
4. Redémarre le worker : `deployer.sh redemarrer worker` (`deployer.sh worker` ne le recrée que si son image a changé).

La clé de chiffrement est `METRICOVE_SECRETS_KEY` dans le `.env` du site si tu la fixes (`openssl rand -hex 32`), sinon `DATA_DIR/secrets.key`, créé au premier usage et sauvegardé avec le volume. Si elle change, retape la connexion de Claude. L'ancien `API_TOKEN` et les variables Claude dans `~/metricove-worker.env` marchent toujours.

## Logs

```bash
cd ~/metricove/deploy
docker compose logs -f metricove   # le planificateur écrit « [scheduler] … » à chaque publication
```

---

## Annexe A : un reverse proxy tourne déjà sur le VPS

Retire le service `caddy` de `deploy/docker-compose.yml`, et publie Metricove sur l'hôte uniquement :

```yaml
  metricove:
    ports:
      - "127.0.0.1:3000:3000"
```

Exemple nginx (avec certbot pour HTTPS) :

```nginx
server {
  server_name metricove.postmelo.ch;
  client_max_body_size 500m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
server {
  server_name postiz.antoinequarroz.ch;
  client_max_body_size 500m;
  location / {
    proxy_pass http://127.0.0.1:4007;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
  }
}
```

Puis : `sudo certbot --nginx -d metricove.postmelo.ch -d postiz.antoinequarroz.ch`.
