import { DIALOGUE, type DialogueLine } from "../../shared/dialogue";

/**
 * Her paragraph when a game ends: picked by the result and how the game ended (the "end_…"
 * groups in shared/dialogue.ts). Pure apart from remembering which ones she said lately.
 */

/**
 * The dialogue triggers for an ending, most specific first. `status` is Lichess's game status
 * ("mate", "resign", "outoftime", "stalemate", "draw", "timeout", "aborted"…); `result` is
 * from Trixie's side, null when the game didn't count.
 */
export function endTriggers(status: string, result: "win" | "loss" | "draw" | null): string[] {
  if (status === "aborted" || status === "noStart") return ["end_aborted"];
  if (!result) return [];
  if (result === "draw") return status === "stalemate" ? ["end_stalemate", "end_draw"] : ["end_draw"];
  // "timeout" is the opponent leaving (a claimed win), not a flag: it gets the general lines.
  const how = status === "mate" ? "mate" : status === "resign" ? "resign" : status === "outoftime" ? "time" : null;
  return how ? [`end_${result}_${how}`, `end_${result}`] : [`end_${result}`];
}

/** Lines said lately are skipped while there's another for the ending. */
const RECENT = 12;

export class EndLines {
  private recent: string[] = [];

  constructor(private readonly deps: { random?: () => number; lines?: DialogueLine[] } = {}) {}

  /** The paragraph for this ending, or null if there's none. */
  pick(status: string, result: "win" | "loss" | "draw" | null): DialogueLine | null {
    const lines = this.deps.lines ?? DIALOGUE;
    for (const trigger of endTriggers(status, result)) {
      const pool = lines.filter((l) => l.enabled && l.trigger === trigger);
      if (pool.length === 0) continue;
      const fresh = pool.filter((l) => !this.recent.includes(l.id));
      const choices = fresh.length > 0 ? fresh : pool;
      const line = choices[Math.floor((this.deps.random ?? Math.random)() * choices.length)] ?? choices[0];
      this.recent = [line.id, ...this.recent.filter((id) => id !== line.id)].slice(0, RECENT);
      return line;
    }
    return null;
  }
}
