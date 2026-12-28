# Publier avec treg

[treg](https://treg.to) relaie les publications vers chaque réseau avec ses propres apps : **tu n'as aucune app développeur à créer**. Publier est gratuit sur Instagram, Facebook, LinkedIn, YouTube et TikTok. Sur X, chaque post coûte environ 0,015 $ (0,20 $ s'il contient un lien), pris sur le solde de l'équipe treg.

## Une équipe treg par jeu de comptes

treg garde **un seul compte par réseau dans chaque équipe**. Pour 6 comptes Instagram, il faut donc 6 équipes. Par exemple :

| Équipe | Comptes |
| --- | --- |
| perso | Instagram 1, TikTok 1, LinkedIn, YouTube, X 1 |
| ig2 | Instagram 2, TikTok 2, X 2 |
| ig3 | Instagram 3, TikTok 3, X 3 |
| ig4 à ig6 | Instagram 4 à 6, TikTok 4 à 6 |

Dans chaque équipe :

```bash
treg connections connect --provider instagram --capability post   # idem tiktok, youtube, facebook
treg connections connect --provider linkedin --capability write    # idem x
treg org agent-new metricove                                       # affiche le jeton une seule fois
```

⚠️ Avant de cliquer sur « Autoriser », le navigateur doit être connecté **au bon compte** : treg branche celui qui est ouvert.

## Brancher Metricove

Dans **Réglages → Comptes et connexions → Équipes treg** (METRI-25) :

1. Donne un nom à l'équipe (par exemple `perso`, `ig2` : lettres minuscules, chiffres ou `_`).
2. Colle le jeton affiché par `treg org agent-new metricove`. Metricove le vérifie auprès de treg, le chiffre (AES-256-GCM, la même clé que les secrets des machines de rendu : `METRICOVE_SECRETS_KEY` ou `DATA_DIR/secrets.key`) et ne le réaffiche jamais.
3. Choisis, si tu veux, le **projet** de l'équipe : ses comptes y sont ajoutés tout de suite, puis à chaque synchronisation.
4. Dans **Comptes**, clique sur « Synchroniser » : Metricove lit chaque équipe et importe ses comptes.

Pas de redémarrage. Avec au moins une équipe dans Réglages, Metricove publie avec treg même sans `PUBLISHER` dans le `.env` ; seul `PUBLIC_URL` reste nécessaire.

Le `.env` marche toujours, en secours. Ses équipes sont listées dans Réglages, en lecture seule :

```env
PUBLISHER=treg
PUBLIC_URL=https://metricove.postmelo.ch
TREG_TOKENS=perso:<jeton>,ig2:<jeton>,ig3:<jeton>
```

Une équipe présente des deux côtés prend le jeton de Réglages. Pour passer du `.env` à Réglages : ajoute l'équipe sous le même nom, vérifie qu'elle est lue, puis retire-la de `TREG_TOKENS`. Si la clé de chiffrement change, les jetons de Réglages deviennent illisibles : retire et rajoute les équipes.

## Ce que fait chaque réseau

| Réseau | Ce qui part | Remarque |
| --- | --- | --- |
| Instagram | Reel (vidéo et légende), post photo, carrousel (2 à 10 photos ou vidéos), story photo ou vidéo | Compte professionnel relié à une Page Facebook. Instagram télécharge le fichier depuis un lien signé de Metricove, valable 24 h. Photos en JPEG, entre 4:5 et 1,91:1 dans le fil. Story vidéo : 60 s au plus. 100 posts par 24 h. |
| Facebook | Reel (vidéo verticale de 3 à 90 s), vidéo, photo ou texte sur la Page, carrousel de photos (2 à 10), story photo ou vidéo | La Page est celle choisie dans la connexion treg. Un carrousel Facebook ne prend que des photos. Le Reel et la story vidéo demandent un réglage de plus (voir plus bas) : sans lui, une vidéo verticale part en vidéo classique. |
| LinkedIn | Texte et vidéo sur ton profil | Pas encore de page entreprise. |
| YouTube | Vidéo ou Short (#Shorts ajouté). Une vidéo verticale de 3 min au plus part en Short, même si le post a été créé avant d'ajouter la chaîne. | Le nombre d'envois par jour est compté par Google pour toute l'app treg, tous ses utilisateurs ensemble, et repart à zéro à 9 h (minuit en Californie) : le soir, il est souvent épuisé. Metricove envoie donc chaque vidéo programmée dès 9 h 05, **en privé**, et YouTube la rend publique à l'heure du post. Si YouTube refuse, nouvel essai toutes les 30 minutes. Déplacer, modifier ou supprimer le post change aussi la vidéo qui attend sur YouTube. Avec sa propre app Google branchée dans treg (`treg connections connect <nom> --client-secret <json> --scopes …`, puis `treg tool update` de l'outil youtube), le quota n'est plus partagé. |
| TikTok | Vidéo publiée avec sa légende, ou envoyée dans **l'app TikTok** | Metricove tente d'abord la publication directe (avec la légende). Tant que TikTok n'a pas audité l'app treg, il la refuse : la vidéo arrive alors dans ta boîte de réception TikTok, **sans légende** (TikTok n'y met que « #Treg »). Colle la légende (bouton « Copier la légende » dans Metricove) et, pour une vidéo générée par Claude Code, active « Contenu généré par IA » (Plus d'options) avant de publier, dans les 24 h. En publication directe, ce marquage est mis automatiquement. Metricove retente la publication directe une fois par jour : dès l'audit, les légendes passent toutes seules. |
| X | Texte seul | Les vidéos ne passent pas encore par treg sur X. |

Les photos importées dans Metricove sont converties en JPEG et remises droites automatiquement.

### Miniature (couverture) des vidéos

Quand une vidéo a une couverture dans Metricove (`PUT /api/media/:id/cover`), elle part avec la vidéo :

- **Instagram** : `cover_url` du Reel (image de la grille du profil).
- **YouTube** : `thumbnails.set` juste après l'envoi, par l'adresse `https://youtube.googleapis.com/upload/youtube/v3/thumbnails/set` via treg. 2 Mo au plus, et la chaîne doit être vérifiée par téléphone (youtube.com/verify), sinon YouTube refuse. Sur un Short, YouTube ne montre pas la miniature partout (le fil Shorts garde une image de la vidéo).
- **Facebook** (Reel ou vidéo) : `POST /{vidéo}/thumbnails` (image en fichier, `is_preferred=true`), retenté 4 fois sur 1 minute pendant que Facebook traite la vidéo.
- **TikTok** : impossible. L'API ne prend qu'un instant de la vidéo (`video_cover_timestamp_ms`), pas une image, et l'envoi dans l'app n'en prend aucun.

Une miniature refusée ne fait pas échouer le post (la vidéo est déjà en ligne) : le résultat du compte reste « Publié », avec la raison en dessous.

Les vidéos sont envoyées à l'heure prévue. Instagram et TikTok demandent quelques minutes de traitement.

## Instagram : la connexion « via la Page »

Meta ne laisse pas encore l'app « Instagram Login » de treg publier. Metricove passe donc par la Page Facebook reliée au compte Instagram. Dans chaque équipe qui a un Instagram :

1. Dans l'app Instagram : Modifier le profil → Page → choisis la Page Facebook de cette équipe.
2. Connecte la méthode Page :

```bash
treg connections connect --provider instagram --capability page-tools
```

Cette connexion utilise aussi Facebook. Metricove le voit et appelle alors la Page par le nom de son outil treg (`facebook`), pour que treg ne confonde pas les deux.

Si une équipe a plusieurs connexions Facebook, Metricove prend seul celle qui a une Page choisie (la plus récente d'abord) et ignore les connexions vides. La page **Réglages** montre ce choix par équipe et permet d'en imposer une. Après un changement, clique sur « Synchroniser » dans Comptes.

## Reels et stories vidéo sur Facebook

Facebook reçoit les vidéos de Reel et de story sur un autre serveur (`rupload.facebook.com`), que treg ne connaît pas par défaut. Une commande par équipe l'ajoute, avec la clé de la Page déjà connectée :

```bash
treg connections ls          # note le numéro (secret) de la connexion Facebook
treg tool add facebook-rupload --base-url https://rupload.facebook.com \
  --binding '{"secret_id":<numéro>,"injector":"oauth","name":"Authorization","format":"OAuth {secret}","secret_field":"page_access_token"}'
```

Sans cet outil, les stories photo marchent, et une story vidéo Facebook échoue avec un message qui renvoie ici. Avec `--bind`, treg ignore `--injector` et `--secret-field` : passe bien par `--binding`. Si tu reconnectes Facebook dans treg, le numéro change : supprime l'outil (`treg tool rm`) et recrée-le.

## Statistiques

La page **Statistiques** lit, pour chaque compte, les abonnés et les derniers posts (vues, j'aime, commentaires, partages). Metricove actualise seul deux fois par jour, et tout de suite avec « Actualiser ».

| Réseau | Ce qui est lu | Remarque |
| --- | --- | --- |
| Instagram | Abonnés, personnes touchées (28 jours), 25 derniers posts | Gratuit. |
| Facebook | Abonnés de la Page, 25 derniers posts | Gratuit. |
| YouTube | Abonnés, 25 dernières vidéos | Gratuit, 3 unités du quota Google par lecture. |
| TikTok | 20 dernières vidéos | Gratuit. La connexion treg doit autoriser la lecture des vidéos. |
| X | Abonnés, 10 derniers posts sur 28 jours | Payant : 0,06 $ au plus par lecture. Lu seulement avec « Actualiser », au plus une fois toutes les 6 heures. |
| LinkedIn | Rien | treg ne donne pas les chiffres d'un profil personnel. |
