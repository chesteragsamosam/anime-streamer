import { DIALOGUE, type DialogueLine } from "../shared/dialogue";
import type { BrainSettings } from "../shared/types";

/**
 * Growing the channel: three moments in her own talk that the line library has no rule for.
 * - After a win: invite chat to like and subscribe (`subscribeAfterWin`).
 * - Every `memberInviteMin` minutes: invite chat to become channel members (never mid fast game).
 * - Chat silent for `chatQuietMin` minutes: ask chat a question to get it talking.
 * Each goes out through her own talk (scripted: the line as written; brain: Gemini writes it
 * fresh, and it waits for approval unless auto-approve is on). The asks are always to chat as a
 * whole, and always free ones, except the members invite, which says watching is fine too.
 */

export const ENGAGE_TRIGGERS = {
  afterWin: "grow_after_win",
  memberInvite: "grow_member_invite",
  chatQuestion: "grow_chat_question",
} as const;

/** She waits for this much quiet first, so she doesn't cut into the end of a line. */
export const QUIET_MS = 4_000;
/** The subscribe ask follows a win within this long, or not at all. */
export const AFTER_WIN_MS = 3 * 60_000;
/** Lines said lately are skipped while another one fits. */
const RECENT = 6;

export interface EngageDeps {
  settings(): Pick<BrainSettings, "subscribeAfterWin" | "memberInviteMin" | "chatQuietMin">;
  /** Her own talk is on (not "off"). */
  on(): boolean;
  /** Nothing is being said, readied, written or waiting for approval. */
  quiet(): boolean;
  /** A fast game is on stream: every silence belongs to the game, so no members invite. */
  busyGame(): boolean;
  /** False when it can't be said right now (it's tried again later). */
  say(line: DialogueLine): boolean;
  now?: () => number;
  random?: () => number;
  lines?: DialogueLine[];
}

export class Engage {
  private quietSince: number | null = null;
  private wonAt: number | null = null;
  private lastInvite: number;
  private lastChat: number;
  /** When she last asked chat a question while it was quiet; reset by the next chat message. */
  private lastAsk = -Infinity;
  private recent: string[] = [];

  constructor(private readonly deps: EngageDeps) {
    const now = this.now();
    // The first members invite comes `memberInviteMin` in, and a question only after real silence.
    this.lastInvite = now;
    this.lastChat = now;
  }

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  /** She just won a game on stream. */
  won() {
    this.wonAt = this.now();
  }

  /** Someone (not her) wrote in chat. */
  chat(at = this.now()) {
    this.lastChat = Math.max(this.lastChat, at);
    this.lastAsk = -Infinity;
  }

  /** Called every second. Returns the line she starts saying, if any. */
  tick(): DialogueLine | null {
    const now = this.now();
    if (!this.deps.on() || !this.deps.quiet()) {
      this.quietSince = null;
      return null;
    }
    this.quietSince ??= now;
    if (now - this.quietSince < QUIET_MS) return null;

    const s = this.deps.settings();
    if (this.wonAt !== null && now - this.wonAt > AFTER_WIN_MS) this.wonAt = null;
    if (this.wonAt !== null && s.subscribeAfterWin) {
      const line = this.speak(ENGAGE_TRIGGERS.afterWin);
      if (line) {
        this.wonAt = null;
        return line;
      }
    }

    const inviteMs = s.memberInviteMin * 60_000;
    if (inviteMs > 0 && now - this.lastInvite >= inviteMs && !this.deps.busyGame()) {
      const line = this.speak(ENGAGE_TRIGGERS.memberInvite);
      if (line) {
        this.lastInvite = now;
        return line;
      }
    }

    // Asks once the silence reaches `chatQuietMin`, then (still nobody typing) every twice that.
    const quietMs = s.chatQuietMin * 60_000;
    if (quietMs > 0 && now - this.lastChat >= quietMs && now - this.lastAsk >= 2 * quietMs) {
      const line = this.speak(ENGAGE_TRIGGERS.chatQuestion);
      if (line) {
        this.lastAsk = now;
        return line;
      }
    }
    return null;
  }

  /** A line for this moment she hasn't said lately, if it can be said now. */
  private speak(trigger: string): DialogueLine | null {
    const pool = (this.deps.lines ?? DIALOGUE).filter((l) => l.enabled && l.trigger === trigger);
    if (!pool.length) return null;
    const fresh = pool.filter((l) => !this.recent.includes(l.id));
    const choices = fresh.length ? fresh : pool;
    const line = choices[Math.min(choices.length - 1, Math.floor((this.deps.random ?? Math.random)() * choices.length))];
    if (!this.deps.say(line)) return null;
    this.recent = [line.id, ...this.recent.filter((id) => id !== line.id)].slice(0, RECENT);
    this.quietSince = null;
    return line;
  }
}
