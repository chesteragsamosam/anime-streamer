import { spokenName } from "../../shared/voice";
import type { AlertKind, ChatMessage, ChatPart, Emotion } from "../../shared/types";
import type { SupportEvent } from "../../shared/memory";

/** The EventSub event types Trixie listens to, with their versions and who they need. */
export const SUBSCRIPTIONS = [
  { type: "channel.chat.message", version: "1", condition: "chat" },
  { type: "channel.chat.message_delete", version: "1", condition: "chat" },
  { type: "channel.chat.clear_user_messages", version: "1", condition: "chat" },
  { type: "channel.chat.clear", version: "1", condition: "chat" },
  { type: "channel.follow", version: "2", condition: "moderator" },
  { type: "channel.subscribe", version: "1", condition: "broadcaster" },
  { type: "channel.subscription.message", version: "1", condition: "broadcaster" },
  { type: "channel.subscription.gift", version: "1", condition: "broadcaster" },
  { type: "channel.raid", version: "1", condition: "raid" },
] as const;

export function conditionFor(kind: (typeof SUBSCRIPTIONS)[number]["condition"], broadcasterId: string, userId: string): Record<string, string> {
  switch (kind) {
    case "chat":
      return { broadcaster_user_id: broadcasterId, user_id: userId };
    case "moderator":
      return { broadcaster_user_id: broadcasterId, moderator_user_id: userId };
    case "broadcaster":
      return { broadcaster_user_id: broadcasterId };
    case "raid":
      return { to_broadcaster_user_id: broadcasterId };
  }
}

// ── Payload shapes (only the fields used) ─────────────────

interface Fragment {
  type: "text" | "emote" | "cheermote" | "mention" | string;
  text: string;
  emote?: { id: string; format?: string[] } | null;
}

export interface ChatMessageEvent {
  chatter_user_id: string;
  chatter_user_login: string;
  chatter_user_name: string;
  message_id: string;
  message: { text: string; fragments?: Fragment[] };
  color?: string;
  badges?: { set_id: string; id: string }[];
  /** Set when the message came from another channel in a Shared Chat session. */
  source_broadcaster_user_id?: string | null;
  broadcaster_user_id: string;
}

export const emoteUrl = (id: string, animated: boolean) =>
  `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(id)}/${animated ? "animated" : "static"}/light/3.0`;

export function toChatMessage(e: ChatMessageEvent, now = Date.now()): ChatMessage {
  const parts: ChatPart[] = [];
  for (const f of e.message.fragments ?? []) {
    if (f.type === "emote" && f.emote?.id) {
      parts.push({ type: "emote", text: f.text, url: emoteUrl(f.emote.id, f.emote.format?.includes("animated") ?? false) });
    } else if (f.text) {
      const last = parts.at(-1);
      if (last?.type === "text") last.text += f.text;
      else parts.push({ type: "text", text: f.text });
    }
  }
  const hasEmote = parts.some((p) => p.type === "emote");
  return {
    id: e.message_id,
    platform: "twitch",
    user: e.chatter_user_login,
    displayName: e.chatter_user_name || e.chatter_user_login,
    color: e.color || undefined,
    text: e.message.text,
    badges: (e.badges ?? []).map((b) => b.set_id),
    parts: hasEmote ? parts : undefined,
    ts: now,
  };
}

/** The chatter may run commands for everyone (no per-user cooldown). */
export const isPrivileged = (badges: readonly string[]) => badges.includes("broadcaster") || badges.includes("moderator");

// ── Alerts ────────────────────────────────────────────────

export interface AlertOut {
  kind: AlertKind;
  title: string;
  detail?: string;
  /** What Trixie says out loud. Never contains the viewer's own message text. */
  line: string;
  emotion: Emotion;
  /** Follows are spoken at most once in a while, so a follow wave isn't a monologue. */
  throttled?: boolean;
  /** Who supported her and how, for her memory (server/memory.ts). */
  support?: Omit<SupportEvent, "at">;
}

const TIER: Record<string, string> = { "1000": "Tier 1", "2000": "Tier 2", "3000": "Tier 3" };
const tier = (t: unknown) => TIER[String(t)] ?? "Sub";

const pick = <T,>(xs: readonly T[], rnd: () => number) => xs[Math.floor(rnd() * xs.length) % xs.length];

/** Turns a follow / sub / raid notification into an overlay alert and a line for Trixie. */
export function toAlert(type: string, ev: Record<string, unknown>, rnd: () => number = Math.random): AlertOut | null {
  const name = (key: string) => String(ev[key] ?? ev[key.replace("_name", "_login")] ?? "someone");
  const login = (key: string) => (typeof ev[key] === "string" && ev[key] ? String(ev[key]).toLowerCase() : undefined);
  const viewer = { platform: "twitch" as const, user: login("user_login"), name: name("user_name") };
  switch (type) {
    case "channel.follow": {
      const who = name("user_name");
      return {
        kind: "follow",
        title: `${who} followed!`,
        line: pick(
          [
            `Thanks for the follow, ${spokenName(who)}! Welcome to the chaos.`,
            `Thanks for following, ${spokenName(who)}! Good taste. Welcome!`,
            `Oh, hi ${spokenName(who)}! Thanks for the follow, stick around.`,
          ],
          rnd,
        ),
        emotion: "happy",
        throttled: true,
        support: { kind: "follow", ...viewer },
      };
    }
    case "channel.subscribe": {
      // Gifted subs are thanked once, through the gift event.
      if (ev.is_gift) return null;
      const who = name("user_name");
      return {
        kind: "sub",
        title: `${who} subscribed!`,
        detail: tier(ev.tier),
        line: `${spokenName(who)}, thank you for the sub! You're officially on team Trixie now.`,
        emotion: "happy",
        support: { kind: "sub", ...viewer, detail: tier(ev.tier) },
      };
    }
    case "channel.subscription.message": {
      const who = name("user_name");
      const months = Number(ev.cumulative_months ?? 0);
      return {
        kind: "sub",
        title: `${who} resubscribed!`,
        detail: months > 1 ? `${months} months · ${tier(ev.tier)}` : tier(ev.tier),
        line: months > 1 ? `${spokenName(who)}, ${months} months?! You're stuck with me now. Thank you!` : `${spokenName(who)}, thanks for sticking with me!`,
        emotion: "happy",
        support: { kind: "resub", ...viewer, amount: months || undefined, detail: tier(ev.tier) },
      };
    }
    case "channel.subscription.gift": {
      const who = ev.is_anonymous ? "Someone" : name("user_name");
      const total = Math.max(1, Number(ev.total ?? 1));
      return {
        kind: "sub",
        title: `${who} gifted ${total} sub${total === 1 ? "" : "s"}!`,
        detail: tier(ev.tier),
        line: total > 1 ? `${spokenName(who)} just gifted ${total} subs! Okay, you're my favorite now.` : `${spokenName(who)} gifted a sub! That's so sweet, thank you!`,
        emotion: "happy",
        support: { kind: "giftsub", platform: "twitch", user: ev.is_anonymous ? undefined : viewer.user, name: who, amount: total, detail: tier(ev.tier) },
      };
    }
    case "channel.raid": {
      const who = name("from_broadcaster_user_name");
      const viewers = Number(ev.viewers ?? 0);
      return {
        kind: "raid",
        title: `${who} is raiding with ${viewers} viewer${viewers === 1 ? "" : "s"}!`,
        line: `Raid! ${spokenName(who)} brought ${viewers} friend${viewers === 1 ? "" : "s"}! Welcome in, you're just in time to watch me sacrifice something.`,
        emotion: "shocked",
        support: { kind: "raid", platform: "twitch", user: login("from_broadcaster_user_login"), name: who, amount: viewers },
      };
    }
    default:
      return null;
  }
}
