"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import type { PostEvent } from "@/lib/post-history";
import type { Account, Post } from "@/lib/types";
import { cn, fmt } from "@/lib/utils";
import { Avatar } from "./ui";

type History = { events: PostEvent[]; links: Record<string, string> };

const DOT: Record<PostEvent["kind"], string> = {
  created: "bg-ink-3",
  status: "bg-ink-2",
  schedule: "bg-ink-3",
  edit: "bg-line-strong",
  attempt: "bg-ink-2",
  published: "bg-ok",
  failed: "bg-danger",
  retry: "bg-warn",
  alert: "bg-warn",
  requeued: "bg-warn",
};

/** The post's timeline (METRI-61): who made it, when it was approved, each send attempt and the network's answer. */
export function PostHistory({ post, accounts }: { post: Post; accounts: Account[] }) {
  const [history, setHistory] = useState<History>();
  const [failed, setFailed] = useState(false);
  // Read again when the scheduler moves the post on (a new try, a new result).
  const version = `${post.status}-${post.attempts ?? 0}-${Object.values(post.results ?? {})
    .map((r) => r.at)
    .join()}`;

  useEffect(() => {
    let live = true;
    fetch(`/api/posts/${post.id}/history`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((h: History) => live && (setHistory(h), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [post.id, version]);

  const byId = new Map(accounts.map((a) => [a.id, a]));
  const links = Object.entries(history?.links ?? {}).filter(([id]) => byId.has(id));

  return (
    <section className="rounded-xl border border-line bg-surface-2/60 p-3 text-[12.5px]">
      <p className="mb-2 font-medium">Historique</p>
      {failed && <p className="text-ink-3">Historique indisponible pour le moment.</p>}
      {!history && !failed && <p className="text-ink-3">Chargement…</p>}
      {history && !history.events.length && <p className="text-ink-3">Rien d’enregistré pour ce post.</p>}
      {history && history.events.length > 0 && (
        <ol className="relative flex flex-col gap-2.5 before:absolute before:top-1.5 before:bottom-1.5 before:left-[3px] before:w-px before:bg-line">
          {history.events.map((e, i) => {
            const a = e.accountId ? byId.get(e.accountId) : undefined;
            return (
              <li key={i} className="relative flex items-start gap-2.5 pl-4">
                <span className={cn("absolute top-[5px] left-0 size-[7px] rounded-full ring-2 ring-surface-2", DOT[e.kind])} />
                <span className="w-[104px] shrink-0 whitespace-nowrap text-ink-3 tabular-nums">{fmt(e.at, "dd.MM HH:mm:ss")}</span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-1.5">
                    {a && <Avatar account={a} size={16} badge={false} />}
                    {a && <span className="font-medium">@{a.handle}</span>}
                    <span className={cn(e.kind === "failed" && "text-danger", e.kind === "published" && "text-ok")}>{e.text}</span>
                  </p>
                  {e.detail && e.kind === "failed" && !e.text.endsWith(e.detail) && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-ink-3 select-none hover:text-ink-2">Réponse de treg</summary>
                      <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-surface p-2 text-[11px] break-all whitespace-pre-wrap text-ink-2">{e.detail}</pre>
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {links.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {links.map(([id, url]) => (
            <a
              key={id}
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1 text-ink-2 transition-colors hover:text-ink"
            >
              Voir sur @{byId.get(id)!.handle}
              <ExternalLink className="size-3" />
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
