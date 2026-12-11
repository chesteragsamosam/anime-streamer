/** Parsing for the bits of the UCI protocol we use. Pure functions, no I/O. */

/** Engine score. UCI reports it from the side to move's point of view. */
export type UciScore = { cp: number } | { mate: number };

export interface UciInfo {
  /** 1 = the best line. Patricia's weakened ("human") mode prints up to 5 lines. */
  multipv: number;
  depth?: number;
  score?: UciScore;
  /** Set on aspiration-window fail lines, whose score is only a bound. */
  bound?: "lowerbound" | "upperbound";
  /** The line the engine expects, in UCI moves; the first is the move it would play. */
  pv?: string[];
}

/** One of the engine's candidate lines at the end of a search. */
export interface EngineLine {
  /** 1 = the best line. */
  multipv: number;
  score: UciScore;
  /** The expected moves; pv[0] is the candidate move. */
  pv: string[];
  depth?: number;
}

/**
 * Keeps the newest exact line for each multipv index (bound lines carry only a bound and a
 * single move, so they're skipped). Returns the list ordered by index.
 */
export function keepLine(lines: readonly EngineLine[], info: UciInfo): EngineLine[] {
  if (!info.score || info.bound || !info.pv?.length) return [...lines];
  const line: EngineLine = { multipv: info.multipv, score: info.score, pv: info.pv, depth: info.depth };
  return [...lines.filter((l) => l.multipv !== info.multipv), line].sort((a, b) => a.multipv - b.multipv);
}

/** Parses an `info ...` line. Returns null for anything else (including `info string`). */
export function parseInfo(line: string): UciInfo | null {
  const t = line.trim().split(/\s+/);
  if (t[0] !== "info" || t[1] === "string") return null;
  const info: UciInfo = { multipv: 1 };
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case "multipv":
        info.multipv = Number(t[++i]) || 1;
        break;
      case "depth":
        info.depth = Number(t[++i]);
        break;
      case "score": {
        const kind = t[++i];
        const value = Number(t[++i]);
        if (Number.isFinite(value)) {
          if (kind === "cp") info.score = { cp: value };
          else if (kind === "mate") info.score = { mate: value };
        }
        if (t[i + 1] === "lowerbound" || t[i + 1] === "upperbound") info.bound = t[++i] as UciInfo["bound"];
        break;
      }
      case "pv":
        // Everything after "pv" is moves; nothing more to read.
        info.pv = t.slice(i + 1);
        i = t.length;
        break;
    }
  }
  return info;
}

/** Parses `bestmove e2e4 [ponder e7e5]`. `move` is null for `bestmove (none)` / `0000`. */
export function parseBestmove(line: string): { move: string | null } | null {
  const t = line.trim().split(/\s+/);
  if (t[0] !== "bestmove") return null;
  const move = t[1];
  return { move: !move || move === "(none)" || move === "0000" ? null : move };
}

/** Turns a side-to-move score into White's point of view (what GameView stores). */
export function toWhitePov(score: UciScore, sideToMove: "white" | "black"): UciScore {
  if (sideToMove === "white") return score;
  return "cp" in score ? { cp: -score.cp } : { mate: -score.mate };
}

/** Builds the `position` command. */
export function positionCommand(initialFen: string | undefined, moves: readonly string[]): string {
  const base = !initialFen || initialFen === "startpos" ? "position startpos" : `position fen ${initialFen}`;
  return moves.length ? `${base} moves ${moves.join(" ")}` : base;
}

/** Both sides' clocks in ms, as Lichess reports them. */
export interface UciClock {
  wtime: number;
  btime: number;
  winc: number;
  binc: number;
}

/**
 * Builds `go` with the real clocks, so the engine budgets its own time
 * (Patricia: hard limit 80% of what's left, soft limit from time/20 + increment,
 * both after Move_Overhead).
 */
export function goCommand(clock: UciClock): string {
  const ms = (n: number) => Math.max(1, Math.round(n));
  return `go wtime ${ms(clock.wtime)} btime ${ms(clock.btime)} winc ${Math.max(0, Math.round(clock.winc))} binc ${Math.max(0, Math.round(clock.binc))}`;
}
