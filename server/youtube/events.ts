import { spokenName } from "../../shared/voice";
import type { ChatMessage } from "../../shared/types";
import type { AlertOut } from "../twitch/events";
import type { LiveChatItem } from "./api";

/** What one YouTube chat item means for the stream. */
export interface ItemEffect {
  /** A line for the overlay's chat (text messages, and the comment on a Super Chat or milestone). */
  chat?: ChatMessage;
  /** A toast plus her spoken thank-you. */
  alert?: AlertOut;
  /** A message a moderator deleted. */
  removeId?: string;
  /** A viewer a moderator timed out or banned: their messages go. */
  removeUser?: string;
}

const pick = <T,>(xs: readonly T[], rnd: () => number) => xs[Math.floor(rnd() * xs.length) % xs.length];

/** "@pawn_storm" → "pawn_storm": the name as she'd say it. */
/** How she says a viewer's name in a thank-you (shared/voice.ts spokenName). */
const spoken = (name: string) => (name.replace(/^@/, "").trim() ? spokenName(name) : "someone");

function badges(a: LiveChatItem["authorDetails"]): string[] {
  const out: string[] = [];
  if (a?.isChatOwner) out.push("broadcaster");
  if (a?.isChatModerator) out.push("moderator");
  if (a?.isChatSponsor) out.push("member");
  if (a?.isVerified) out.push("verified");
  return out;
}

function chatOf(item: LiveChatItem, text: string, now: number): ChatMessage | undefined {
  const a = item.authorDetails;
  if (!a || !text.trim()) return undefined;
  return {
    id: item.id,
    user: a.channelId,
    displayName: a.displayName || "someone",
    text,
    badges: badges(a),
    platform: "youtube",
    ts: Date.parse(item.snippet.publishedAt ?? "") || now,
  };
}

/** Moderators and the channel owner skip the per-viewer command wait. */
export const isPrivileged = (a: LiveChatItem["authorDetails"]) => Boolean(a?.isChatOwner || a?.isChatModerator);

/**
 * Reads one chat item. Her thank-you lines name the viewer but never read out what they wrote
 * (persona.md: chat is never read verbatim).
 */
export function readItem(item: LiveChatItem, now = Date.now(), rnd: () => number = Math.random): ItemEffect {
  const s = item.snippet;
  const who = item.authorDetails?.displayName ?? "Someone";
  const name = spoken(who);
  const viewer = { platform: "youtube" as const, user: item.authorDetails?.channelId || undefined, name: who.replace(/^@/, "") };
  switch (s.type) {
    case "textMessageEvent":
      return { chat: chatOf(item, s.textMessageDetails?.messageText ?? s.displayMessage ?? "", now) };

    case "tombstone":
      return { removeId: item.id };

    case "userBannedEvent": {
      const id = s.userBannedDetails?.bannedUserDetails?.channelId;
      return id ? { removeUser: id } : {};
    }

    case "superChatEvent": {
      const d = s.superChatDetails ?? {};
      return {
        chat: chatOf(item, d.userComment ?? "", now),
        alert: {
          kind: "superchat",
          title: `${who} sent a Super Chat!`,
          detail: d.amountDisplayString,
          emotion: "happy",
          line: pick(
            [
              `[excited] ${name}, thank you so much for the Super Chat!`,
              `[gasps] A Super Chat from ${name}? You're the best! Long live Queen Trixie!`,
              `[giggles] Thank you, ${name}! That one goes straight into my sacrifice fund.`,
            ],
            rnd,
          ),
          support: { kind: "superchat", ...viewer, detail: d.amountDisplayString },
        },
      };
    }

    case "superStickerEvent": {
      const d = s.superStickerDetails ?? {};
      return {
        alert: {
          kind: "superchat",
          title: `${who} sent a Super Sticker!`,
          detail: [d.superStickerMetadata?.altText, d.amountDisplayString].filter(Boolean).join(" · ") || undefined,
          emotion: "happy",
          line: pick([`[excited] Ooh, a sticker! Thank you, ${name}!`, `[giggles] Thanks for the Super Sticker, ${name}!`], rnd),
          support: { kind: "superchat", ...viewer, detail: d.amountDisplayString },
        },
      };
    }

    case "newSponsorEvent": {
      const d = s.newSponsorDetails ?? {};
      return {
        alert: {
          kind: "member",
          title: d.isUpgrade ? `${who} upgraded their membership!` : `${who} became a member!`,
          detail: d.memberLevelName,
          emotion: "happy",
          line: d.isUpgrade
            ? `[excited] ${name} leveled up their membership! Thank you!`
            : pick([`[excited] Welcome to the Little Trixlings, ${name}! Thanks for becoming a member!`, `${name} just joined the members! [giggles] Bow down, Little Trixlings, we have a new royal!`], rnd),
          support: { kind: "member", ...viewer, detail: d.memberLevelName },
        },
      };
    }

    case "memberMilestoneChatEvent": {
      const d = s.memberMilestoneChatDetails ?? {};
      const months = d.memberMonth ?? 0;
      return {
        chat: chatOf(item, d.userComment ?? "", now),
        alert: {
          kind: "member",
          title: months ? `${who}: ${months} months as a member!` : `${who} is still a member!`,
          detail: d.memberLevelName,
          emotion: "happy",
          line: months ? `[excited] ${months} months, ${name}! Trixie's most loyal Little Trixling!` : `[excited] Thank you for staying, ${name}!`,
          support: { kind: "resub", ...viewer, amount: months || undefined, detail: d.memberLevelName },
        },
      };
    }

    case "membershipGiftingEvent": {
      const n = s.membershipGiftingDetails?.giftMembershipsCount ?? 1;
      return {
        alert: {
          kind: "gift",
          title: `${who} gifted ${n} membership${n === 1 ? "" : "s"}!`,
          detail: s.membershipGiftingDetails?.giftMembershipsLevelName,
          emotion: "shocked",
          line: n === 1 ? `[gasps] ${name} gifted a membership! So generous!` : `[shouts] ${name} just gifted ${n} memberships! Little Trixlings, say thank you!`,
          support: { kind: "giftsub", ...viewer, amount: n },
        },
      };
    }

    case "giftEvent": {
      const d = s.giftDetails ?? {};
      return {
        alert: {
          kind: "gift",
          title: `${who} sent ${d.giftName ?? d.altText ?? "a gift"}!`,
          detail: d.comboCount && d.comboCount > 1 ? `×${d.comboCount}` : undefined,
          emotion: "happy",
          line: `[giggles] Thank you for the gift, ${name}!`,
          // Gifts can come in bursts: one spoken thank-you in a while, the toast every time.
          throttled: true,
          support: { kind: "gift", ...viewer, amount: d.comboCount && d.comboCount > 1 ? d.comboCount : undefined, detail: d.giftName ?? d.altText },
        },
      };
    }

    // giftMembershipReceivedEvent (one per receiver: too many to thank), polls, members-only mode…
    default:
      return {};
  }
}
