import { isYoutubeShort, postProblems } from "./formats";
import type { Media, Network, PostFormat, YouTubeOptions } from "./types";

// The check before publishing (METRI-60): what each network would refuse (red: the post can't be validated) or what
// will publish but badly (orange: Antoine decides). The same rules in « À valider » and on the server.

export type CheckLevel = "red" | "orange";
export type Check = { level: CheckLevel; text: string };
/** green: nothing to say. */
export type CheckColor = "green" | "orange" | "red";

type MediaShape = Pick<Media, "kind" | "aspect" | "duration" | "width" | "height" | "mime">;

const LABEL: Record<Network, string> = { instagram: "Instagram", facebook: "Facebook", x: "X", linkedin: "LinkedIn", youtube: "YouTube", tiktok: "TikTok" };

/** Longest caption each network takes (characters as the network counts them). X: without X Premium. */
export const CAPTION_MAX: Record<Network, number> = { instagram: 2200, tiktok: 2200, facebook: 63206, linkedin: 3000, x: 280, youtube: 5000 };
/** Instagram refuses more than 30 hashtags and 20 mentions; it advises 3 to 5 hashtags. */
export const IG_HASHTAGS = { max: 30, advised: 5 };
export const IG_MENTIONS_MAX = 20;
/** YouTube titles: 100 characters at most. */
export const YOUTUBE_TITLE_MAX = 100;
/** Video length each network takes, in seconds. */
export const VIDEO_SECONDS: Partial<Record<Network, { min: number; max: number }>> = {
  instagram: { min: 3, max: 15 * 60 },
  tiktok: { min: 3, max: 10 * 60 },
  x: { min: 0.5, max: 140 },
  linkedin: { min: 3, max: 30 * 60 },
};

/** Characters as the networks count them: an emoji is one, not two. */
const chars = (s: string) => [...s].length;
const hashtags = (s: string) => s.match(/(^|\s)#[\p{L}\p{N}_]+/gu)?.length ?? 0;
const mentions = (s: string) => s.match(/(^|\s)@[\w.]+/g)?.length ?? 0;
const secs = (n: number) => (n >= 60 ? `${Math.floor(n / 60)} min${n % 60 ? ` ${Math.round(n % 60)} s` : ""}` : `${Math.round(n * 10) / 10} s`);

/**
 * Everything worth saying before a post is validated, worst first. `items`: its photos and videos in order (undefined
 * where one is missing from the library). Red ones are the reasons the post can't go out as it is.
 */
export function postChecks(input: { format?: PostFormat; items: (MediaShape | undefined)[]; networks: Network[]; caption: string; youtube?: YouTubeOptions }): Check[] {
  const { format, networks, caption, youtube } = input;
  const red: string[] = [];
  const orange: string[] = [];
  const has = (n: Network) => networks.includes(n);

  if (!networks.length) red.push("Le post n'a plus de compte.");
  if (input.items.some((m) => !m)) red.push("Une photo ou une vidéo du post n'est plus dans la bibliothèque.");
  const items = input.items.filter((m): m is MediaShape => !!m);
  if (networks.length && items.length === input.items.length) red.push(...postProblems({ format, items, networks }));

  // A file that would arrive empty or cut (like the 6.8 s rush): the networks fail it at publishing time.
  if (items.some((m) => m.kind === "video" && !(m.duration > 0))) red.push("Une vidéo du post semble vide ou illisible (durée 0 s) : refais-la ou remplace-la.");

  const video = items.length === 1 && items[0].kind === "video" ? items[0] : undefined;
  if (video && video.duration > 0 && format !== "story") {
    for (const n of networks) {
      const lim = VIDEO_SECONDS[n];
      if (lim && video.duration < lim.min) red.push(`${LABEL[n]} refuse les vidéos de moins de ${secs(lim.min)} (celle-ci : ${secs(video.duration)}).`);
      if (lim && video.duration > lim.max) red.push(`${LABEL[n]} refuse les vidéos de plus de ${secs(lim.max)} (celle-ci : ${secs(video.duration)}).`);
    }
    if (has("youtube") && youtube?.format === "short" && !isYoutubeShort(video))
      red.push(`YouTube ne publie en Short qu'une vidéo verticale de 3 min au plus (celle-ci : ${video.aspect}, ${secs(video.duration)}) : choisis « Vidéo » dans les options YouTube.`);
    const vertical = networks.filter((n) => n === "tiktok" || n === "instagram");
    if (video.aspect !== "9:16" && vertical.length) orange.push(`${vertical.map((n) => LABEL[n]).join(" et ")} montre${vertical.length > 1 ? "nt" : ""} les vidéos en vertical : celle-ci (${video.aspect}) aura des bandes.`);
  }

  // The caption, per network.
  const text = caption.trim();
  if (!text && format !== "story") orange.push("Le post n'a pas de légende.");
  for (const n of networks) {
    if (n === "youtube") continue;
    const max = CAPTION_MAX[n];
    if (chars(caption) <= max) continue;
    if (n === "x") orange.push(`X coupe les textes à ${max} caractères sans X Premium (celui-ci : ${chars(caption)}).`);
    else red.push(`La légende est trop longue pour ${LABEL[n]} : ${chars(caption)} caractères pour ${max} au plus.`);
  }
  if (has("youtube")) {
    // Without a title, the first line of the caption is used; either way it is cut at 100 characters.
    const title = youtube?.title?.trim() || caption.split("\n")[0].trim();
    if (chars(title) > YOUTUBE_TITLE_MAX) orange.push(`Le titre YouTube sera coupé à ${YOUTUBE_TITLE_MAX} caractères (il en fait ${chars(title)}).`);
    if (chars(caption) > CAPTION_MAX.youtube) red.push(`La description YouTube fait ${chars(caption)} caractères pour ${CAPTION_MAX.youtube} au plus.`);
  }
  if (has("instagram")) {
    const tags = hashtags(caption);
    if (tags > IG_HASHTAGS.max) red.push(`Instagram refuse plus de ${IG_HASHTAGS.max} hashtags (ici : ${tags}).`);
    else if (tags > IG_HASHTAGS.advised) orange.push(`${tags} hashtags : Instagram en conseille ${IG_HASHTAGS.advised} au plus.`);
    const at = mentions(caption);
    if (at > IG_MENTIONS_MAX) red.push(`Instagram refuse plus de ${IG_MENTIONS_MAX} mentions (ici : ${at}).`);
  }

  return [...new Set(red)].map((t): Check => ({ level: "red", text: t })).concat([...new Set(orange)].map((t) => ({ level: "orange", text: t })));
}

/** The colour of the pill: red as soon as one check is red. */
export const checkColor = (checks: Check[]): CheckColor => (checks.some((c) => c.level === "red") ? "red" : checks.length ? "orange" : "green");
