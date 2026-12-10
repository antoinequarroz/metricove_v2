import Link from "next/link";
import { LEGAL_REVIEWED, LEGAL_VERSION } from "@/lib/legal";
import { Logo } from "./logo";

/** The frame of a public legal page (METRI-80): readable without signing in. */
export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh px-5 py-10">
      <article className="mx-auto max-w-2xl">
        <Link href="/login" className="inline-flex items-center gap-2 text-[14px] font-semibold">
          <Logo className="size-6" />
          Metricove
        </Link>
        <h1 className="mt-8 font-display text-[40px] leading-none">{title}</h1>
        <p className="mt-3 text-[13px] text-ink-3">Version du {LEGAL_VERSION}</p>
        {!LEGAL_REVIEWED && (
          <p className="mt-4 rounded-lg border border-line-strong bg-surface px-4 py-3 text-[13px] text-ink-2">
            Version provisoire, en cours de relecture juridique. Elle s&apos;applique déjà et sera remplacée par la version relue.
          </p>
        )}
        <div className="legal mt-8 flex flex-col gap-6 text-[15px] leading-relaxed text-ink-2 [&_h2]:mb-2 [&_h2]:text-[17px] [&_h2]:font-semibold [&_h2]:text-ink [&_li]:ml-5 [&_li]:list-disc [&_p+p]:mt-2 [&_ul+p]:mt-3 [&_ul]:mt-2 [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-1">
          {children}
        </div>
        <nav className="mt-12 flex flex-wrap gap-4 border-t border-line pt-5 text-[13px] text-ink-3">
          <Link href="/conditions" className="hover:text-ink">
            Conditions d&apos;utilisation
          </Link>
          <Link href="/confidentialite" className="hover:text-ink">
            Confidentialité
          </Link>
          <Link href="/login" className="hover:text-ink">
            Se connecter
          </Link>
        </nav>
      </article>
    </main>
  );
}

/** Where to write: LEGAL_CONTACT on the server, else the person who invited them. */
export function Contact() {
  const mail = process.env.LEGAL_CONTACT?.trim();
  return mail ? (
    <a href={`mailto:${mail}`} className="font-medium text-ink underline underline-offset-2">
      {mail}
    </a>
  ) : (
    <>la personne qui t&apos;a invité sur Metricove</>
  );
}
