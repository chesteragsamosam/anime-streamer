import { DIALOGUE, fillLine, type DialogueLine } from "../../shared/dialogue";
import type { GameView, RematchMoment } from "../../shared/types";
import { spokenName } from "../../shared/voice";

/**
 * The start of a game on stream: she greets her opponent by name (an old friend, a stranger or
 * the Lichess computer), then names the opening once it has one. Each once per game, at the
 * first quiet moment, while it's still the start. The lines are the "greet…" and
 * "opening_named" groups in shared/dialogue.ts, filled in here; with Gemini writing her talk,
 * it writes its own line for the moment (it knows the opponent, their bio and the opening).
 */

/** The greeting is for the first moves only. */
export const GREET_PLIES = 10;
/** The opening is named once both sides have shown a little (3 moves each), until move 15. */
export const OPENING_FROM_PLY = 6;
export const OPENING_UNTIL_PLY = 30;
/** For a person: wait this long for the lookup of their past games with her (a rematch?). */
export const SCOUT_WAIT_MS = 3_000;
/** Lines said lately are skipped while there's another one. */
const RECENT = 12;
export const REMATCH_MEMORY_GAP_MS = 10 * 60_000;

const REMATCH_BANTER: Record<RematchMoment, string> = {
  won_on_time: "I won on the clock last time. Let's see who runs it better today.",
  lost_on_time: "You flagged me last time. I'm keeping one eye on the clock this time.",
  won_by_mate: "I got the checkmate last time. I have a feeling you came back with a plan.",
  lost_by_mate: "You checkmated me last time. I've been looking forward to the rematch.",
  stalemate: "We finished in stalemate last time. Chess has a mean sense of humor.",
  draw: "We drew last time. I had a feeling we'd need another game.",
};

/** Her favorite openings have their own lines (repertoire.ts), said by the bot. */
const FAVORITE = /Smith-Morra|Alien Gambit/;

export const isEngineName = (name: string) => /^Stockfish level \d/i.test(name);

/** "Caro-Kann Defense: Advance Variation, Short Variation" → "Caro-Kann Defense". */
export const spokenOpening = (name: string) => name.split(":")[0].trim();

export interface GameIntroDeps {
  /** Nothing (but filler talk) is being said or waiting. */
  quiet(): boolean;
  /** False when it won't be said after all (then it's tried again next tick). */
  say(line: DialogueLine, verifiedRematch?: boolean): boolean;
  now?(): number;
  random?(): number;
  lines?: DialogueLine[];
}

export class GameIntro {
  private gameId: string | null = null;
  private firstSeen = 0;
  private greeted = false;
  private openingSaid = false;
  private recent: string[] = [];
  private rematchSpoken = new Map<string, number>();

  constructor(private readonly deps: GameIntroDeps) {}

  /** Every second with the game on stream (null otherwise). Returns what she starts saying. */
  tick(view: GameView | null): DialogueLine | null {
    if (!view || view.status !== "started") return null;
    const now = (this.deps.now ?? Date.now)();
    if (view.id !== this.gameId) {
      this.gameId = view.id;
      this.firstSeen = now;
      this.greeted = false;
      this.openingSaid = false;
    }
    const ply = view.moves.length;
    // Too late for either: picked up mid-game (a restart), or she never had a quiet moment.
    if (ply >= GREET_PLIES) this.greeted = true;
    if (ply > OPENING_UNTIL_PLY) this.openingSaid = true;
    if (this.greeted && this.openingSaid) return null;
    if (!this.deps.quiet()) return null;

    if (!this.greeted) {
      const opp = view.trixieColor === "white" ? view.black : view.white;
      const engine = isEngineName(opp.name);
      // Who they are comes a moment after the game starts; a rematch is worth the wait.
      if (!engine && !view.opponentInfo && now - this.firstSeen < SCOUT_WAIT_MS) return null;
      const past = view.opponentInfo?.vsTrixie;
      const rematch = Boolean(past && past.wins + past.draws + past.losses > 0);
      const trigger = engine ? "game_greeting_engine" : rematch ? "game_greeting_rematch" : "game_greeting";
      const opponent = engine ? opp.name : spokenName(opp.name);
      const opponentKey = opp.name.toLowerCase();
      for (const [key, at] of this.rematchSpoken) {
        if (now - at >= REMATCH_MEMORY_GAP_MS) this.rematchSpoken.delete(key);
      }
      const moment = rematch && !engine && !this.rematchSpoken.has(opponentKey) ? view.opponentInfo?.lastVsTrixie : undefined;
      const memory = moment ? REMATCH_BANTER[moment] : undefined;
      const line = this.sayFrom(trigger, { opponent }, memory ? `${opponent}! ${memory}` : undefined);
      if (line) {
        this.greeted = true;
        if (memory) this.rematchSpoken.set(opponentKey, now);
      }
      return line;
    }

    if (!this.openingSaid && ply >= OPENING_FROM_PLY && view.opening) {
      if (FAVORITE.test(view.opening.name)) {
        this.openingSaid = true;
        return null;
      }
      const line = this.sayFrom("opening_named", { opening: spokenOpening(view.opening.name) });
      if (line) this.openingSaid = true;
      return line;
    }
    return null;
  }

  private sayFrom(trigger: string, fill: { opponent?: string; opening?: string }, verifiedText?: string): DialogueLine | null {
    const pool = (this.deps.lines ?? DIALOGUE).filter((l) => l.enabled && l.trigger === trigger);
    if (pool.length === 0) return null;
    const fresh = pool.filter((l) => !this.recent.includes(l.id));
    const from = fresh.length > 0 ? fresh : pool;
    const pick = from[Math.floor((this.deps.random ?? Math.random)() * from.length)] ?? from[0];
    const filled = fillLine(pick, fill);
    if (!filled) return null;
    const line = verifiedText ? { ...filled, text: verifiedText, script: undefined } : filled;
    if (!this.deps.say(line, Boolean(verifiedText))) return null;
    this.recent = [pick.id, ...this.recent.filter((id) => id !== pick.id)].slice(0, RECENT);
    return line;
  }
}
