import type { BrainSettings } from "../../shared/types";

/**
 * Why a chat message is (or isn't) worth an answer:
 * - mention: it names her, so she always may answer (cooldowns still apply)
 * - question: it asks something
 * - chatter: anything else; answered now and then (`chancePct`)
 * - newcomer: the viewer's first message ever; always welcomed (even a bare "hi")
 */
export type MessageKind = "newcomer" | "mention" | "question" | "chatter";
export type Classified = { kind: MessageKind } | { skip: string };

/** Chat bots whose messages are announcements, not conversation. */
const CHAT_BOTS = new Set(["nightbot", "streamelements", "streamlabs", "moobot", "fossabot", "wizebot", "sery_bot", "botrixoficial", "soundalerts"]);

/** Anything that looks like a link: she never reads those out. */
export const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|gg|tv|io|ly|me|xyz|ru|co)\b)/i;
const MAX_LEN = 300;

/**
 * Rude or nasty: she never answers it (her hard-coded replies would thank it warmly), and never
 * reads out a name like it. Word stems, so "fucking" and "retarded" count too.
 */
export const RUDE =
  /\b(fuck|shit|bitch|cunt|dick|cock|pussy|whore|slut|retard|faggot|fag|nigg|kys|kill yourself|kill urself|rape|nazi|hitler|porn|nude|nudes|stfu|you suck|u suck|idiot|moron|stupid|dumb|ugly|loser|trash bot|garbage bot)/i;

/**
 * `names`: what she's called in chat (lowercase): "trixie", her channel handle…
 * `newcomer`: it's their first message ever, so even "hi" is worth a welcome.
 */
export function classify(text: string, user: string, names: readonly string[], newcomer = false): Classified {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return { skip: "empty" };
  if (t.startsWith("!")) return { skip: "command" };
  if (CHAT_BOTS.has(user.toLowerCase())) return { skip: "chat bot" };
  if (LINK.test(t)) return { skip: "link" };
  if (RUDE.test(t) || RUDE.test(user)) return { skip: "rude" };
  if (t.length > MAX_LEN) return { skip: "too long" };
  if (newcomer) return { kind: "newcomer" };

  const words: string[] = t.toLowerCase().match(/[\p{L}\p{N}_']+/gu) ?? [];
  const mentioned = names.some((n) => words.includes(n) || t.toLowerCase().includes(`@${n}`));
  if (mentioned) return { kind: "mention" };
  // Emote spam, "lol", "gg": nothing to answer.
  if (words.length < 3) return { skip: "too short" };
  if (t.includes("?")) return { kind: "question" };
  return { kind: "chatter" };
}

/**
 * Who she may answer right now: at most one reply every `replyGapSec` for the whole chat,
 * and once every `userGapSec` per chatter.
 */
export class ReplyGate {
  private lastAny = -Infinity;
  private lastBy = new Map<string, number>();

  /** Why not, or null when she may answer (the cooldowns start). */
  take(user: string, settings: Pick<BrainSettings, "replyGapSec" | "userGapSec">, now: number, skipReplyGap = false): string | null {
    if (!skipReplyGap && now - this.lastAny < settings.replyGapSec * 1000) return "reply gap";
    if (now - (this.lastBy.get(user) ?? -Infinity) < settings.userGapSec * 1000) return "chatter gap";
    this.lastAny = now;
    this.lastBy.set(user, now);
    if (this.lastBy.size > 1_000) {
      for (const [u, t] of this.lastBy) if (now - t > settings.userGapSec * 1000) this.lastBy.delete(u);
    }
    return null;
  }
}

/** Should she try to answer this message? (Before the cooldowns.) */
export function wantsReply(c: Classified, settings: Pick<BrainSettings, "mentionsOnly" | "chancePct">, rnd: () => number): string | null {
  if ("skip" in c) return c.skip;
  if (c.kind === "newcomer" || c.kind === "mention") return null;
  if (settings.mentionsOnly) return "mentions only";
  if (c.kind === "question") return null;
  return rnd() * 100 < settings.chancePct ? null : "not picked";
}
