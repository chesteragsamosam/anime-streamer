import { DIALOGUE, type DialogueLine } from "../../shared/dialogue";
import { defaultGameTalk, type TalkStyle } from "../../shared/game-talk";
import type { GameTalk, MoveCommentMode } from "../../shared/types";
import type { LastMove } from "./game-state";
import type { Color } from "./types";

/** What a move was, for picking a comment. Special moves come first: castling is also a king move. */
export type MoveKind =
  | "pawn_move"
  | "knight_move"
  | "bishop_move"
  | "rook_move"
  | "queen_move"
  | "king_move"
  | "castle_short"
  | "castle_long"
  | "en_passant"
  | "promotion"
  | "underpromotion";

const PIECE_KIND: Record<string, MoveKind> = {
  p: "pawn_move",
  n: "knight_move",
  b: "bishop_move",
  r: "rook_move",
  q: "queen_move",
  k: "king_move",
};

export function moveKind(m: Pick<LastMove, "piece" | "flags" | "promotion">): MoveKind {
  if (m.flags.includes("k")) return "castle_short";
  if (m.flags.includes("q")) return "castle_long";
  if (m.flags.includes("e")) return "en_passant";
  if (m.promotion) return m.promotion === "q" ? "promotion" : "underpromotion";
  return PIECE_KIND[m.piece] ?? "pawn_move";
}

export const isSpecial = (kind: MoveKind) => !kind.endsWith("_move");

/** The dialogue trigger for a move: "my_knight_move", "opponent_en_passant"… */
export const moveTrigger = (m: LastMove, trixieColor: Color) => `${m.color === trixieColor ? "my" : "opponent"}_${moveKind(m)}`;

/**
 * Something a move did that she can comment on (server/lichess/move-events.ts). Special ones
 * (a check, a fork, castling…) are said even in "special" mode and in long games; ordinary
 * ones (a capture, a piece moved) only in fast games with move comments on "every".
 */
export interface MoveEvent {
  trigger: string;
  special: boolean;
}

/** Lines said lately are skipped while there's another choice. */
const RECENT = 16;

/** How special a trigger is: the highest priority of its lines (0–100), or null without lines. */
export function triggerPriority(trigger: string, lines: readonly DialogueLine[] = DIALOGUE): number | null {
  let best: number | null = null;
  for (const l of lines) if (l.enabled && l.trigger === trigger && (best === null || l.priority > best)) best = l.priority;
  return best;
}

export interface CommentatorDeps {
  mode: () => MoveCommentMode;
  /** How she talks in this game right now: "think" (long game) or "moves" (fast game, low clock). */
  style?: () => TalkStyle;
  /** The pacing: the gap between comments and what counts as urgent. */
  talk?: () => GameTalk;
  /** She isn't talking (or only saying how she feels, which a comment cuts short) and nothing is waiting. */
  quiet: () => boolean;
  /** Nothing is waiting (she may be finishing a line): room for an urgent comment. */
  queueEmpty: () => boolean;
  /** False when the line won't be said after all (her own talk is off, or Gemini can't write now). */
  say: (line: DialogueLine) => unknown;
  now?: () => number;
  random?: () => number;
  lines?: DialogueLine[];
}

/**
 * A line after a move, about the most special thing it did (by its lines' priority). At most
 * one every `moveGapSec`, and only when she's quiet, never queued behind other talk (a comment
 * about three moves ago is just confusing). An urgent move (priority ≥ `urgentPriority`: a
 * royal fork, a queen taken, a blunder…) doesn't wait: it's said as soon as nothing is waiting.
 * In a long game ("think") only special moves get a comment; the silences are for thinking out
 * loud. The mating move is left to the game-over lines.
 */
export class MoveCommentator {
  private lastAt = -Infinity;
  private recent: string[] = [];

  constructor(private readonly deps: CommentatorDeps) {}

  private get lines() {
    return this.deps.lines ?? DIALOGUE;
  }

  /**
   * The line she says for this move, or null when she stays quiet. Of the move's `events` (from
   * moveEvents: captures, threats, checks…) the most special one with lines is the one; without
   * events, the kind of move.
   */
  onMove(move: LastMove, trixieColor: Color, events?: MoveEvent[]): DialogueLine | null {
    const mode = this.deps.mode();
    if (mode === "off" || move.san.includes("#")) return null;
    const list = events ?? [{ trigger: moveTrigger(move, trixieColor), special: isSpecial(moveKind(move)) }];
    const onlySpecial = mode === "special" || this.deps.style?.() === "think";
    let best: { trigger: string; priority: number } | null = null;
    for (const e of list) {
      if (onlySpecial && !e.special) continue;
      const priority = triggerPriority(e.trigger, this.lines);
      if (priority !== null && (!best || priority > best.priority)) best = { trigger: e.trigger, priority };
    }
    return best ? this.tryToSay(best.trigger, best.priority) : null;
  }

  /**
   * A line for a big moment the move judge spotted (a sacrifice, a brilliant move, a blunder).
   * Paced like a move comment by its priority; never when comments are off.
   */
  react(trigger: string): DialogueLine | null {
    if (this.deps.mode() === "off") return null;
    const priority = triggerPriority(trigger, this.lines);
    return priority === null ? null : this.tryToSay(trigger, priority);
  }

  private tryToSay(trigger: string, priority: number): DialogueLine | null {
    const now = (this.deps.now ?? Date.now)();
    const talk = this.deps.talk?.() ?? defaultGameTalk();
    const room =
      priority >= talk.urgentPriority
        ? this.deps.queueEmpty()
        : this.deps.quiet() && now - this.lastAt >= talk.moveGapSec * 1000;
    return room ? this.speak(trigger, now) : null;
  }

  private speak(trigger: string, now: number): DialogueLine | null {
    const pool = this.lines.filter((l) => l.enabled && l.trigger === trigger);
    if (pool.length === 0) return null;
    const line = this.pick(pool);
    // Only a line that is said counts: a refused one leaves the gap and the fresh lines as they were.
    if (this.deps.say(line) === false) return null;
    this.recent = [line.id, ...this.recent.filter((id) => id !== line.id)].slice(0, RECENT);
    this.lastAt = now;
    return line;
  }

  /** A random line not said lately; if all were, the one said longest ago. */
  private pick(pool: DialogueLine[]): DialogueLine {
    const fresh = pool.filter((l) => !this.recent.includes(l.id));
    if (fresh.length > 0) return fresh[Math.floor((this.deps.random ?? Math.random)() * fresh.length)] ?? fresh[0];
    return pool.reduce((a, b) => (this.recent.indexOf(b.id) > this.recent.indexOf(a.id) ? b : a));
  }
}
