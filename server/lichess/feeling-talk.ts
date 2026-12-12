import { DIALOGUE, type DialogueLine } from "../../shared/dialogue";
import { timeTrouble } from "../../shared/game-talk";
import { readFeeling } from "../../shared/feelings";
import type { GameView } from "../../shared/types";

/**
 * In the silences of a fast game (between move comments), a short line about how she feels
 * right now: the same feeling the overlay's heart badge on her webcam shows (shared/feelings.ts).
 * The lines are the "feel_…" groups in shared/dialogue.ts.
 */

/** Lines said lately are skipped while there's another for the feeling. */
const RECENT = 30;

export interface FeelingTalkDeps {
  /** Seconds of quiet before she says how she feels; 0 = never. */
  gapSec: () => number;
  /** She isn't talking and nothing is waiting. */
  quiet: () => boolean;
  /** False when the line won't be said after all. */
  say: (line: DialogueLine) => unknown;
  now?: () => number;
  random?: () => number;
  lines?: DialogueLine[];
}

export class FeelingTalk {
  private quietSince: number | null = null;
  private lastSwing?: string;
  private recent: string[] = [];

  constructor(private readonly deps: FeelingTalkDeps) {}

  /** Called every second with the fast game on stream (null otherwise). Returns what she starts saying. */
  tick(game: GameView | null): DialogueLine | null {
    const now = (this.deps.now ?? Date.now)();
    const gap = this.deps.gapSec() * 1000;
    if (!game || game.status !== "started" || gap <= 0 || !this.deps.quiet()) {
      this.quietSince = now;
      return null;
    }
    this.quietSince ??= now;
    if (now - this.quietSince < gap) return null;
    return this.sayFor(game, now);
  }

  /** When she has been quiet too long (server/idle-talk.ts): how she feels, now. Not when switched off (0). */
  force(game: GameView): DialogueLine | null {
    if (this.deps.gapSec() <= 0 || game.status !== "started") return null;
    return this.sayFor(game, (this.deps.now ?? Date.now)());
  }

  private sayFor(game: GameView, now: number): DialogueLine | null {
    // The badge still shows the clock. Only a fresh evaluation swing breaks the quiet.
    const rushed = timeTrouble(game, now);
    const feeling = readFeeling(rushed ? { ...game, clockRunning: false } : game, now);
    const swing = feeling.key === "goodNews" || feeling.key === "badNews";
    const sample = game.evalHistory?.at(-1);
    const key = `${game.id}:${sample?.ply}`;
    if (rushed && (!swing || key === this.lastSwing || !sample || game.moves.length - sample.ply > 2)) return null;
    if (feeling.over) return null;
    const trigger = `feel_${feeling.key}`;
    const pool = (this.deps.lines ?? DIALOGUE).filter((l) => l.enabled && l.trigger === trigger);
    if (pool.length === 0) return null;
    const fresh = pool.filter((l) => !this.recent.includes(l.id));
    const line = fresh.length > 0
      ? (fresh[Math.floor((this.deps.random ?? Math.random)() * fresh.length)] ?? fresh[0])
      : pool.reduce((a, b) => (this.recent.indexOf(b.id) > this.recent.indexOf(a.id) ? b : a));
    this.quietSince = now;
    if (this.deps.say(line) === false) return null;
    if (swing) this.lastSwing = key;
    this.recent = [line.id, ...this.recent.filter((id) => id !== line.id)].slice(0, RECENT);
    return line;
  }
}
