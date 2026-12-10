import type { Metadata } from "next";
import Link from "next/link";
import { Contact, LegalPage } from "@/components/legal-page";
import { OPERATOR } from "@/lib/legal";

export const metadata: Metadata = { title: "Conditions d'utilisation · Metricove" };
export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <LegalPage title="Conditions d'utilisation">
      <section>
        <h2>Ce qu&apos;est Metricove</h2>
        <p>
          Metricove est un outil pour préparer, faire valider et publier des posts sur les réseaux sociaux, avec l&apos;aide d&apos;une IA qui écrit, propose des plans et
          monte des vidéos. Il est exploité par {OPERATOR.name} ({OPERATOR.country}).
        </p>
      </section>
      <section>
        <h2>Ton espace</h2>
        <p>Chaque client a son propre espace. Ce que tu y mets (projets, comptes, médias, posts) n&apos;est visible que des personnes que ton espace invite, et de l&apos;exploitant pour le faire fonctionner.</p>
        <p>L&apos;admin de l&apos;espace choisit qui entre et avec quel rôle. Il répond des personnes qu&apos;il invite.</p>
      </section>
      <section>
        <h2>À qui appartiennent les contenus</h2>
        <ul>
          <li>Ce que tu apportes (textes, logos, photos, vidéos, stratégie) reste à toi.</li>
          <li>Ce que l&apos;IA produit pour ton espace (textes, plans, visuels, montages) t&apos;appartient aussi, dans la mesure où le droit le permet. Tu peux l&apos;utiliser librement, y compris hors de Metricove.</li>
          <li>Tu accordes à Metricove le droit de traiter tes contenus, seulement pour te rendre le service : les stocker, les montrer à ton espace, les envoyer aux sous-traitants et aux réseaux que tu choisis.</li>
          <li>Metricove n&apos;utilise pas tes contenus pour entraîner une IA ni pour faire de la publicité.</li>
        </ul>
      </section>
      <section>
        <h2>Ce que tu t&apos;engages à faire</h2>
        <ul>
          <li>Publier seulement des contenus que tu as le droit de publier (droits d&apos;auteur, droit à l&apos;image, marques).</li>
          <li>Respecter les règles de chaque réseau social.</li>
          <li>Relire ce que l&apos;IA propose avant de le valider : un post validé part en ton nom.</li>
          <li>Garder ton accès pour toi.</li>
        </ul>
      </section>
      <section>
        <h2>Ce que Metricove ne garantit pas</h2>
        <p>Les réseaux sociaux peuvent refuser un post, changer leurs règles ou couper un accès. Metricove te prévient d&apos;un échec et réessaie, sans pouvoir garantir qu&apos;un post parte. L&apos;IA peut se tromper : c&apos;est pourquoi chaque post passe par une validation.</p>
      </section>
      <section>
        <h2>Tes données</h2>
        <p>
          Ce que Metricove collecte, chez qui c&apos;est traité et comment tout récupérer ou tout supprimer est expliqué dans la page <Link href="/confidentialite" className="font-medium text-ink underline underline-offset-2">Confidentialité</Link>.
        </p>
      </section>
      <section>
        <h2>Fin de l&apos;utilisation</h2>
        <p>Tu peux arrêter quand tu veux : exporte ton espace, puis demande sa suppression (Réglages → Données). L&apos;exploitant peut fermer un espace qui ne respecte pas ces conditions, après t&apos;avoir prévenu sauf urgence.</p>
      </section>
      <section>
        <h2>Droit applicable</h2>
        <p>Ces conditions relèvent du droit suisse. Pour toute question, écris à <Contact />.</p>
      </section>
    </LegalPage>
  );
}
