import type { Metadata } from "next";
import { Contact, LegalPage } from "@/components/legal-page";
import { OPERATOR, PROCESSORS } from "@/lib/legal";

export const metadata: Metadata = { title: "Confidentialité · Metricove" };
export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <LegalPage title="Confidentialité">
      <section>
        <h2>Qui est responsable</h2>
        <p>
          {OPERATOR.name} ({OPERATOR.country}) exploite Metricove et répond du traitement de tes données, selon la loi suisse sur la protection des données (nLPD) et, pour les personnes dans l&apos;Union
          européenne, le RGPD. Pour toute demande : <Contact />.
        </p>
      </section>
      <section>
        <h2>Ce que Metricove garde</h2>
        <ul>
          <li>Ton adresse e-mail et ton nom, pour te connecter avec ton Compte PostMelo et te reconnaître dans ton espace.</li>
          <li>Ce que tu mets dans ton espace : projets, comptes de réseaux, stratégie, charte, médias, posts, commentaires et leur historique.</li>
          <li>Les statistiques publiques de tes comptes et de tes posts, lues chez les réseaux.</li>
          <li>Des journaux techniques (connexions, erreurs), gardés le temps de faire fonctionner et de sécuriser le service.</li>
        </ul>
        <p>Pas de publicité, pas de revente, pas de pistage d&apos;un site à l&apos;autre. Le seul cookie sert à te garder connecté.</p>
      </section>
      <section>
        <h2>Pourquoi</h2>
        <p>Pour te rendre le service que tu as demandé (le contrat), et pour le sécuriser (intérêt légitime). Rien d&apos;autre.</p>
      </section>
      <section>
        <h2>Les sous-traitants</h2>
        <p>Pour fonctionner, Metricove confie une partie du travail à ces services. Certains sont hors de Suisse : le transfert s&apos;appuie alors sur leurs garanties contractuelles (clauses types).</p>
        <div className="mt-3 overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-[13.5px]">
            <thead className="bg-surface text-[12px] uppercase tracking-wide text-ink-3">
              <tr>
                <th className="px-3 py-2 font-medium">Service</th>
                <th className="px-3 py-2 font-medium">Ce qu&apos;il fait</th>
                <th className="px-3 py-2 font-medium">Données</th>
                <th className="px-3 py-2 font-medium">Où</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {PROCESSORS.map((p) => (
                <tr key={p.name} className="align-top">
                  <td className="px-3 py-2 font-medium text-ink">{p.name}</td>
                  <td className="px-3 py-2">
                    {p.role}
                    {p.when && <span className="block text-[12px] text-ink-3">{p.when}</span>}
                  </td>
                  <td className="px-3 py-2">{p.data}</td>
                  <td className="px-3 py-2">{p.where}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>Combien de temps</h2>
        <p>Tant que ton espace existe. Une fois sa suppression demandée, tout est effacé dans les 30 jours, y compris les fichiers. Les sauvegardes du serveur tournent et disparaissent ensuite d&apos;elles-mêmes.</p>
      </section>
      <section>
        <h2>Tes droits</h2>
        <ul>
          <li>Voir et récupérer tes données : l&apos;admin de ton espace télécharge tout dans Réglages → Données (un fichier, médias compris).</li>
          <li>Les faire corriger : directement dans l&apos;app, ou sur demande.</li>
          <li>Les faire supprimer : Réglages → Données → Demander la suppression, ou sur demande.</li>
          <li>T&apos;opposer à un traitement, ou te plaindre auprès du Préposé fédéral (PFPDT) ou de l&apos;autorité de ton pays.</li>
        </ul>
      </section>
    </LegalPage>
  );
}
