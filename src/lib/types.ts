export type Network = "instagram" | "facebook" | "x" | "linkedin" | "youtube" | "tiktok";

export type YouTubeOptions = {
  title: string;
  /** A Short is a vertical video of 3 minutes or less. */
  format: "video" | "short";
  privacy: "public" | "unlisted" | "private";
};

/** "review": prepared by an agent (autopilot, Claude, Hermes), it waits for Antoine to validate it. */
export type PostStatus = "draft" | "review" | "scheduled" | "publishing" | "published" | "failed";

/** A request Antoine made on a post waiting for validation: Claude rewrites the caption (a Mac "caption" job). */
export type ReviewNote = {
  id: string;
  text: string;
  at: string;
  state: "pending" | "done" | "failed";
  jobId?: string;
  error?: string;
  /** Kept as a rule of the project's style (« Garder comme règle »). */
  kept?: boolean;
};

/** The formats « Refaire en… » makes by itself. */
export type RemakeKind = "carousel" | "photo" | "reel";

/** An earlier version of a post waiting for validation: its caption, and its media when « Refaire en… » replaced them. */
export type PostVersion = {
  caption: string;
  /** When it was replaced. */
  at: string;
  mediaId?: string;
  mediaIds?: string[];
  format?: PostFormat;
  /** The version was replaced by a remake in this format. */
  remade?: RemakeKind;
};

/** What happened to a post while it waited for validation: requests, the versions it had before, a remake on the way. */
export type PostReview = {
  notes: ReviewNote[];
  /** Earlier versions, oldest first. */
  versions: PostVersion[];
  /**
   * « Refaire en… » on the way: Claude writes the new version (pending), the page draws the slides Claude wrote
   * (render, carousel and photo only), or it failed.
   */
  remake?: { kind: RemakeKind; jobId: string; at: string; state: "pending" | "render" | "failed"; error?: string };
  /** Idées du lundi (METRI-76): the idea the post comes from, with the format Claude proposes for it and why. */
  idea?: { text: string; format: string; why?: string; pillar?: string };
};

export type Account = {
  id: string;
  network: Network;
  name: string;
  handle: string;
  /** Hue used for the generated avatar. */
  hue: number;
  followers: number;
  connected: boolean;
  avatarUrl?: string;
  /** Id of the account on the publishing service (Postiz integration id, etc.). */
  externalId?: string;
  /** Provider type on the publishing service, e.g. "instagram-standalone" or "linkedin-page". */
  providerKind?: string;
};

export type MediaSource = "claude-code" | "upload" | "hermes";

export type MediaKind = "video" | "image";

/**
 * The design a photo, a video or a post was made with (proposals 1 and 3 of the workflow review, 10.12.2026): the
 * style of the project, the engine that made it and, when known, the kind of hook. Kept on the media when it is made,
 * passed on to the post, so that the statistics can say which design works (« Par design » in the weekly report).
 */
export type PostDesign = {
  /** Name shown in the statistics: the style's name in Metricove ("Carnet de lecture") or a design an agent names. */
  style: string;
  /** Id of the project's style, when the design is a Metricove style ("default" for the main one). */
  styleId?: string;
  projectId?: string;
  /** What made it: facecam, signature, plateau, anime, carrousel, photo, or a name an agent gives (autopilote-v1…). */
  engine?: string;
  /** Kind of hook, when known (question, liste, histoire…). */
  hook?: string;
};

/**
 * Where a post goes on Instagram and Facebook: the feed (a Reel for a video, a photo post
 * for a photo) or a story (gone after 24 hours). The other networks only have the feed.
 */
export type PostFormat = "feed" | "story";

export type Media = {
  id: string;
  title: string;
  /** A video, or a photo. */
  kind: MediaKind;
  /** Pixels, when known. */
  width?: number;
  height?: number;
  /** File type, e.g. "image/jpeg" or "video/mp4", when there is a file. */
  mime?: string;
  /** Seconds. 0 for a photo. */
  duration: number;
  aspect: "9:16" | "1:1" | "16:9";
  source: MediaSource;
  createdAt: string;
  /** Two hues for the generated thumbnail when there is no poster image. */
  hues: [number, number];
  /** Public URL of the file, served by the app. */
  url?: string;
  /** Feed cover image (thumbnail shown on the profile grid), when there is one. */
  cover?: string;
  /** The design it was made with, when Metricove or an agent knows it. */
  design?: PostDesign;
};

/** Result of publishing a post on one account. */
export type TargetResult = {
  status: "published" | "failed";
  error?: string;
  externalId?: string;
  /** Published, but something went wrong on the side (e.g. the thumbnail was refused). */
  note?: string;
  /** Sent ahead: the network holds it, private, and makes it public by itself at this hour (YouTube). */
  goesLiveAt?: string;
  at: string;
};

export type Post = {
  id: string;
  accountIds: string[];
  caption: string;
  /** The first (or only) photo or video. */
  mediaId?: string;
  /**
   * A carousel: every photo and video, in order (2 to 10). The first is also `mediaId`.
   * Absent when the post has a single media.
   */
  mediaIds?: string[];
  /** Feed by default. */
  format?: PostFormat;
  scheduledAt: string;
  status: PostStatus;
  /** Who created the post. */
  origin: "manual" | "claude-code" | "hermes";
  /** Who prepared it, in words ("Autopilote LivreMatch", "Stratégie"…), when an agent did. */
  preparedBy?: string;
  /** The design of its media (or the one an agent named), for the statistics by design. */
  design?: PostDesign;
  /** When the post was first saved. Absent on posts older than this field. */
  createdAt?: string;
  /** Requests and earlier captions of a post that waited for validation. */
  review?: PostReview;
  /** Only used when a YouTube channel is selected. */
  youtube?: YouTubeOptions;
  results?: Record<string, TargetResult>;
  error?: string;
  /** Publications tried for this post (first send and automatic retries). Reset when the post is edited or retried by hand. */
  attempts?: number;
  /** When the scheduler tries a failed post again by itself. Absent: no automatic retry left. */
  retryAt?: string;
  /** When Antoine was told by mail that the post failed for good. */
  alertedAt?: string;
};

/** A named group of accounts, e.g. one brand or one client. An account can be in several projects. */
export type Project = {
  id: string;
  name: string;
  hue: number;
  accountIds: string[];
};

export type AppState = {
  accounts: Account[];
  projects: Project[];
  media: Media[];
  posts: Post[];
  publisher: { name: string; label: string; ready: boolean; detail?: string };
  integrations: { hermes: boolean; inbox: boolean };
  /** State of Claude's connection, as the last jobs showed it (METRI-24). */
  ai?: { state: "ok" | "auth" | "limit" | "unknown"; label: string };
  /** The space shown (METRI-72): Antoine (owner), possibly looking at a client's space, or a client in theirs. */
  space?: {
    id: string;
    name: string;
    owner: boolean;
    viewing: boolean;
    /** Their role in the space (METRI-73): admin, createur or valide. */
    role: "admin" | "createur" | "valide";
    email?: string;
    /** Whether a creator's post goes out without a validation. */
    creatorsPublish: boolean;
    /** The guided start of a client space (METRI-74), for its admins: steps done or skipped, out of `total`. */
    onboarding?: { progress: number; total: number; complete: boolean; hidden: boolean };
  };
};

/** Numbers read from a network for one account. Missing values mean the network does not give them. */
export type AccountStats = {
  accountId: string;
  fetchedAt: string;
  followers?: number;
  /** Days covered by views, reach and interactions. */
  period?: number;
  views?: number;
  reach?: number;
  /** Likes, comments, shares and saves together. */
  interactions?: number;
  /** Why the last refresh failed. The numbers above are then the last ones that worked. */
  error?: string;
};

/** One post as the network reports it. */
export type PostStat = {
  accountId: string;
  network: Network;
  externalId: string;
  caption?: string;
  url?: string;
  thumb?: string;
  publishedAt?: string;
  views?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
};

export type StatsPayload = {
  accounts: AccountStats[];
  posts: PostStat[];
  /** Follower count per day, for the small trend line. */
  history: { accountId: string; day: string; followers: number }[];
  /** Whether the current publisher can read statistics at all. */
  available: boolean;
};
