// Le cadre légal de Metricove (METRI-80): qui l'exploite, à qui écrire, et les sous-traitants. Les pages
// /conditions et /confidentialite s'en servent ; une seule liste à tenir à jour.

/** Who runs Metricove and where to write. LEGAL_CONTACT on the server: the address shown on the pages. */
export const OPERATOR = { name: "Antoine Quarroz", country: "Suisse" };

/** Last change of the texts, and whether a lawyer has read them (until then, a notice says they are provisional). */
export const LEGAL_VERSION = "10 décembre 2026";
export const LEGAL_REVIEWED = false;

export type Processor = { name: string; role: string; data: string; where: string; when?: string };

export const PROCESSORS: Processor[] = [
  { name: "Infomaniak", role: "Hébergement du serveur et de la base de données", data: "Toutes les données de ton espace", where: "Suisse" },
  { name: "Stockage objet compatible S3", role: "Stockage des vidéos et des images", data: "Tes médias", where: "Selon le fournisseur choisi", when: "Si le stockage externe est activé" },
  { name: "Anthropic (Claude)", role: "IA qui écrit les textes, propose les plans et prépare les montages", data: "Ta stratégie, ta charte, tes textes et les consignes des montages", where: "États-Unis" },
  { name: "ElevenLabs", role: "Voix off et musique", data: "Les textes lus et les consignes de musique", where: "États-Unis et Union européenne", when: "Si une voix ou une musique est générée" },
  { name: "Google (Gemini, Lyria)", role: "Voix, musique et lecture d'images", data: "Les textes et les consignes envoyés", where: "États-Unis et Union européenne", when: "Si ce fournisseur est choisi" },
  { name: "treg", role: "Relais de publication vers les réseaux sociaux", data: "Les posts à publier et leurs médias", where: "Union européenne et États-Unis" },
  { name: "Réseaux sociaux (Meta, TikTok, YouTube, X, LinkedIn)", role: "Destinataires des publications", data: "Ce que tu publies", where: "Selon chaque réseau", when: "Quand un post part" },
  { name: "Pexels", role: "Recherche d'images et de vidéos libres de droits", data: "Les mots-clés de recherche, aucune donnée personnelle", where: "Allemagne et États-Unis", when: "Si des plans de coupe sont cherchés" },
  { name: "Stripe", role: "Paiement de l'abonnement et factures", data: "Ton adresse e-mail, tes coordonnées de paiement (jamais vues par Metricove) et tes factures", where: "Irlande et États-Unis", when: "Si tu paies ton abonnement par carte" },
  { name: "Fournisseur de mail (SMTP)", role: "Envoi des invitations et des résumés", data: "Ton adresse e-mail et le contenu des mails", where: "Selon le fournisseur configuré" },
];
