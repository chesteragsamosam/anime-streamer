import type { SupportEvent } from "./memory";
import type { QueueRole, QueueSource } from "./types";

/** Higher wins when someone is several things at once. */
const RANK: Record<QueueRole, number> = { anonymous: 0, viewer: 1, follower: 2, gifter: 3, sub: 4, member: 4 };

export const ROLE_LABEL: Record<QueueRole, string> = {
  anonymous: "Anonymous",
  viewer: "Viewer",
  follower: "Follower",
  gifter: "Gifter",
  sub: "Sub",
  member: "Member",
};

export const SOURCE_LABEL: Record<QueueSource, string> = { twitch: "Twitch", youtube: "YouTube", lichess: "Lichess" };

/** Support that makes someone a "Gifter" for the rest of the stream. */
const GIFTS: ReadonlySet<SupportEvent["kind"]> = new Set(["giftsub", "superchat", "gift"]);

/**
 * The tag for someone joining from chat: Sub (Twitch) or Member (YouTube) from their badges, then
 * Gifter (gift subs, Super Chats or gifts this stream), then Follower (Twitch only: YouTube doesn't
 * say who's subscribed), else Viewer.
 */
export function queueRole(who: { platform: "twitch" | "youtube"; badges: readonly string[]; follows?: boolean; gifted?: boolean }): QueueRole {
  if (who.platform === "twitch" && who.badges.includes("subscriber")) return "sub";
  if (who.platform === "youtube" && who.badges.includes("member")) return "member";
  if (who.gifted) return "gifter";
  if (who.platform === "twitch" && who.follows) return "follower";
  return "viewer";
}

/** Did `name` gift or Super Chat this stream (from the supporters list, newest first)? */
export function gaveThisStream(name: string, supporters: readonly SupportEvent[]): boolean {
  const key = name.replace(/^@/, "").toLowerCase();
  return supporters.some((e) => GIFTS.has(e.kind) && e.name.replace(/^@/, "").toLowerCase() === key);
}

/** The higher of two tags. */
export const higherRole = (a: QueueRole, b: QueueRole): QueueRole => (RANK[b] > RANK[a] ? b : a);
