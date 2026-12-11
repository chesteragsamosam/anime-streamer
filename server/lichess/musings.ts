import { DIALOGUE, type DialogueLine } from "../../shared/dialogue";
import { winChance } from "../../shared/material";
import type { GameView, MusingMode } from "../../shared/types";

/**
 * Thinking out loud during a game: when she has been quiet for a while, a paragraph about how
 * the game feels right now (the opening, a tense middlegame, winning, losing, the endgame).
 * The lines are the "muse_…" groups in shared/dialogue.ts.
 */

export type MusingTrigger = "muse_opening" | "muse_tense" | "muse_winning" | "muse_losing" | "muse_endgame";

/** Silence before she starts thinking out loud, and the least time between two musings. */
export const MUSING_TIMING: Record<Exclude<MusingMode, "off">, { quietMs: number; gapMs: number }> = {
  often: { quietMs: 20_000, gapMs: 60_000 },
  sometimes: { quietMs: 40_000, gapMs: 150_000 },
};
/** The opening: her first moves. */
const OPENING_PLIES = 16;
/** The endgame: queens, rooks and minor pieces worth this much or less, both sides together. */
const ENDGAME_PIECES = 13;
/** Musings said lately are skipped while there's another one for the situation. */
const RECENT = 40;

const PIECE_VALUE: Record<string, number> = { n: 3, b: 3, r: 5, q: 9 };

/** Both sides' pieces (no pawns or kings) in points. */
export function pieceMaterial(fen: string): number {
  let sum = 0;
  for (const ch of fen.split(" ")[0] ?? "") sum += PIECE_VALUE[ch.toLowerCase()] ?? 0;
  return sum;
}

/** Which kind of musing fits the game right now, or null when it's no time for one. */
export function musingSituation(game: GameView, nowMs: number): MusingTrigger | null {
  if (game.status !== "started") return null;
  if (game.moves.length < OPENING_PLIES) return "muse_opening";
  if (pieceMaterial(game.fen) <= ENDGAME_PIECES) return "muse_endgame";
  const last = game.evalHistory?.at(-1);
  const chance = last ? winChance(last.cp, game.trixieColor) : 0.5;
  if (chance >= 0.75) return "muse_winning";
  if (chance <= 0.25) return "muse_losing";
  return "muse_tense";
}

export interface MusingDeps {
  mode: () => MusingMode;
  /** She isn't talking and nothing is waiting. */
  quiet: () => boolean;
  /** False when the line won't be said after all. */
  say: (line: DialogueLine) => unknown;
  now?: () => number;
  random?: () => number;
  lines?: DialogueLine[];
}

export class Musings {
  private quietSince: number | null = null;
  private lastAt = -Infinity;
  private recent: string[] = [];

  constructor(private readonly deps: MusingDeps) {}

  /** Called every few seconds with the game on stream (null when there is none). Returns what she starts saying. */
  tick(game: GameView | null): DialogueLine | null {
    const now = (this.deps.now ?? Date.now)();
    const mode = this.deps.mode();
    if (mode === "off" || !game || !this.deps.quiet()) {
      this.quietSince = now;
      return null;
    }
    this.quietSince ??= now;
    const { quietMs, gapMs } = MUSING_TIMING[mode];
    if (now - this.quietSince < quietMs || now - this.lastAt < gapMs) return null;
    return this.sayFor(game, now);
  }

  /**
   * When she has been quiet too long (server/idle-talk.ts): a musing now, without waiting for
   * this mode's quiet stretch, if musings are on and the last one was long enough ago.
   */
  force(game: GameView): DialogueLine | null {
    const now = (this.deps.now ?? Date.now)();
    const mode = this.deps.mode();
    if (mode === "off" || now - this.lastAt < MUSING_TIMING[mode].gapMs) return null;
    return this.sayFor(game, now);
  }

  private sayFor(game: GameView, now: number): DialogueLine | null {
    const trigger = musingSituation(game, now);
    if (!trigger) return null;
    const pool = (this.deps.lines ?? DIALOGUE).filter((l) => l.enabled && l.trigger === trigger);
    if (pool.length === 0) return null;
    const fresh = pool.filter((l) => !this.recent.includes(l.id));
    const choices = fresh.length > 0 ? fresh : pool;
    const line = choices[Math.floor((this.deps.random ?? Math.random)() * choices.length)] ?? choices[0];
    this.quietSince = now;
    if (this.deps.say(line) === false) return null;
    this.recent = [line.id, ...this.recent.filter((id) => id !== line.id)].slice(0, RECENT);
    this.lastAt = now;
    return line;
  }
}

/** Musing ids start with this: a comment about something big on the board may cut one short. */
export const isMusing = (lineId: string | undefined) => Boolean(lineId?.startsWith("muse_"));
