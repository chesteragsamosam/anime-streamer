import { nameWithSay } from "./voice";
import type { ChatPlatform } from "./types";

/**
 * What Gemini may know when it writes a line for her (server/brain/knowledge.ts). The prompt panel
 * lets you pick; her own Gemini talk and Gemini chat replies always get all of it.
 */
export const KNOWLEDGE = [
  { key: "stream", label: "The stream now", hint: "playing or between games, who's waiting, the rules" },
  { key: "game", label: "The game & eval", hint: "opponent, moves, opening, engine score, clocks" },
  { key: "session", label: "Today's games", hint: "results, colours, opponents, openings" },
  { key: "chat", label: "Chat & support", hint: "recent chat (answered or unread), follows, subs, gifts, raids, her last lines" },
  { key: "ratings", label: "Her ratings", hint: "her Lichess rating for each speed" },
  { key: "memory", label: "Her memories", hint: "past streams, new friends, long-time supporters" },
] as const;

export type KnowledgeKey = (typeof KNOWLEDGE)[number]["key"];
export const KNOWLEDGE_KEYS: readonly KnowledgeKey[] = KNOWLEDGE.map((k) => k.key);
/** Ticked in the prompt panel until you change them: what the old stream snapshot covered. */
export const DEFAULT_KNOWLEDGE: readonly KnowledgeKey[] = ["stream", "game"];
export const isKnowledgeKey = (v: unknown): v is KnowledgeKey => KNOWLEDGE_KEYS.includes(v as KnowledgeKey);

/** Support from a viewer, as her memory keeps it. */
export type SupportKind = "follow" | "sub" | "resub" | "giftsub" | "raid" | "superchat" | "member" | "gift";

export interface SupportEvent {
  kind: SupportKind;
  platform: ChatPlatform;
  /** Twitch login or YouTube channel id; missing for anonymous gifts. */
  user?: string;
  name: string;
  /** Subs gifted, raiders brought, months subscribed… */
  amount?: number;
  /** "$5.00", "Tier 1"… */
  detail?: string;
  at: number;
}

/** One viewer in her memory, across every stream. */
export interface ViewerRecord {
  /** "twitch:pawn_storm", "youtube:UC…". */
  key: string;
  platform: ChatPlatform;
  user: string;
  /** The name they last showed. */
  name: string;
  firstSeen: number;
  lastSeen: number;
  /** Streams they showed up in (chatted or supported). */
  streams: number;
  /** The stream they were last counted in. */
  lastStream?: string;
  messages: number;
  followedAt?: number;
  /** Subscriptions and memberships of their own, renewals included. */
  subs: number;
  /** Subs or memberships they gifted to others. */
  giftedSubs: number;
  /** Super Chats, Super Stickers and gifts. */
  gifts: number;
  raids: number;
  /** Yours, from the Memory tab. */
  note?: string;
}

/** Someone she has played on Lichess, with her results against them. */
export interface OpponentRecord {
  /** Lichess username as shown. */
  name: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  firstPlayed: number;
  lastPlayed: number;
}

/** A diary entry: one stream, as she remembers it. */
export interface StreamDiary {
  id: string;
  startedAt: number;
  endedAt: number;
  games: { played: number; wins: number; losses: number; draws: number };
  newFriends: string[];
  supporters: string[];
  /** Her own words (Gemini), or the plain facts when Gemini couldn't write it. */
  text: string;
  /** Written from the facts alone (Gemini failed or isn't set up). */
  plain?: boolean;
}

export type FriendStatus = "new" | "returning" | "regular" | "supporter" | "longtime";

export const FRIEND_LABEL: Record<FriendStatus, string> = {
  new: "new friend",
  returning: "came back",
  regular: "regular",
  supporter: "supporter",
  longtime: "long-time supporter",
};

/** How close a viewer is, from how often they came and what they did. */
export function friendStatus(v: Pick<ViewerRecord, "streams" | "subs" | "giftedSubs" | "gifts" | "raids">): FriendStatus {
  const support = v.subs + v.giftedSubs + v.gifts + v.raids;
  if (v.streams >= 10 || (v.streams >= 5 && support > 0)) return "longtime";
  if (support > 0) return "supporter";
  if (v.streams >= 3) return "regular";
  if (v.streams <= 1) return "new";
  return "returning";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const monthYear = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", year: "numeric" });

/** One line about a viewer, for Gemini and the Memory tab. */
export function describeViewer(v: ViewerRecord): string {
  const facts = [
    `${FRIEND_LABEL[friendStatus(v)]}`,
    v.streams > 1 ? `${plural(v.streams, "stream")} since ${monthYear(v.firstSeen)}` : "first stream with her",
    v.messages ? plural(v.messages, "message") : "",
    v.followedAt ? "follows her" : "",
    v.subs ? `subscribed ${plural(v.subs, "time")}` : "",
    v.giftedSubs ? `gifted ${plural(v.giftedSubs, "sub")}` : "",
    v.gifts ? `sent ${plural(v.gifts, "gift")} or Super Chat${v.gifts === 1 ? "" : "s"}` : "",
    v.raids ? `raided ${plural(v.raids, "time")}` : "",
  ].filter(Boolean);
  const platform = v.platform === "youtube" ? "YouTube" : v.platform === "twitch" ? "Twitch" : v.platform;
  return `${nameWithSay(v.name)} (${platform}): ${facts.join(", ")}.${v.note ? ` Streamer's note: ${v.note}` : ""}`;
}

/** What the Memory tab shows. */
export interface MemoryView {
  story: string;
  diary: StreamDiary[];
  viewers: (ViewerRecord & { status: FriendStatus })[];
  viewerCount: number;
  opponents: OpponentRecord[];
  current: {
    id: string;
    startedAt: number;
    lastActivity: number;
    games: number;
    chatters: number;
    messages: number;
    events: number;
    /** Lines she said, and chat messages she answered. */
    lines: number;
    replies: number;
    newFriends: string[];
  };
  /** Gemini is writing the diary entry. */
  writing: boolean;
}

/** Edits from the Memory tab. */
export type MemoryEdit =
  | { type: "note"; key: string; note: string }
  | { type: "forget"; key: string }
  | { type: "story"; text: string }
  | { type: "diary"; id: string; text: string }
  | { type: "deleteDiary"; id: string };

/** Answer to admin:memoryEnd. */
export type MemoryEndResult = { ok: true; diary: StreamDiary | null; note?: string } | { ok: false; error: string };
