import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { constants as osConstants, setPriority } from "node:os";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { EngineError } from "../engine/patricia";
import { keepLine, parseBestmove, parseInfo, toWhitePov, type EngineLine, type UciScore } from "../engine/uci";

/**
 * Stockfish as a second, separate engine that only explains: it never picks Trixie's moves
 * (Patricia does, in server/engine/patricia.ts) and nothing it finds goes back into her play.
 * It is kept small on purpose so Patricia isn't slowed: few threads, a small hash, a short fixed
 * time per position, and a lower OS priority than Patricia's process.
 */

export interface StockfishOptions {
  path: string;
  /** UCI Threads. Keep it low (1) so Patricia keeps the CPU. */
  threads: number;
  /** UCI Hash in MB. */
  hashMb: number;
  /** Run below normal OS priority, so Patricia wins any fight for the CPU. Default on. */
  lowPriority?: boolean;
  /** Called when the process exits on its own (crash). It restarts on the next analysis. */
  onExit?: (code: number | null) => void;
}

/** What Stockfish thinks of one position. */
export interface Analysis {
  fen: string;
  /** Its score from White's side. */
  white: UciScore;
  /**
   * Its best line, UCI moves from `fen`. pv[0] is the best move for the side to move: private
   * to the explainer (judging moves, explaining blunders after the fact), never shown live.
   */
  pv: string[];
  depth: number;
}

/** The part of the engine the explainer uses (tests pass a fake). */
export interface AnalysisEngine {
  analyse(fen: string, movetimeMs: number): Promise<Analysis>;
}

type Waiter = { match: (line: string) => boolean; resolve: (line: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/** "w" or "b" from a FEN. */
const sideOf = (fen: string): "white" | "black" => (fen.split(" ")[1] === "b" ? "black" : "white");

export class StockfishEngine implements AnalysisEngine {
  name = "Stockfish";
  private proc: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private waiters = new Set<Waiter>();
  private lineHandlers = new Set<(line: string) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private quitting = false;

  constructor(private readonly opts: StockfishOptions) {}

  get running() {
    return this.proc !== null;
  }

  /** Starts the process and does the UCI handshake. Safe to call repeatedly. */
  start(): Promise<void> {
    if (this.proc) return Promise.resolve();
    this.starting ??= this.boot().finally(() => (this.starting = null));
    return this.starting;
  }

  private async boot() {
    this.quitting = false;
    const proc = spawn(this.opts.path, [], { cwd: dirname(this.opts.path), stdio: "pipe", windowsHide: true });
    this.proc = proc;

    const spawnFailed = new Promise<never>((_, reject) => {
      proc.once("error", (err) => reject(new EngineError(`Could not start Stockfish: ${err.message}`)));
    });
    spawnFailed.catch(() => {}); // only awaited during the handshake
    proc.once("exit", (code) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.failWaiters(new EngineError(`Stockfish exited (code ${code ?? "?"})`));
      if (!this.quitting) this.opts.onExit?.(code);
    });
    proc.stdin.on("error", () => {}); // EPIPE after a crash; the exit handler reports it.
    if (this.opts.lowPriority !== false && proc.pid) {
      try {
        setPriority(proc.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // Not allowed here (some containers): it still runs with one thread and a short time.
      }
    }

    createInterface({ input: proc.stdout }).on("line", (line) => {
      for (const h of this.lineHandlers) h(line);
      for (const w of [...this.waiters]) {
        if (w.match(line)) {
          this.waiters.delete(w);
          clearTimeout(w.timer);
          w.resolve(line);
        }
      }
    });

    const idName = (line: string) => {
      const m = /^id name (.+)$/.exec(line);
      if (m) this.name = m[1].trim();
    };
    this.lineHandlers.add(idName);
    try {
      this.send("uci");
      await Promise.race([this.waitFor((l) => l.trim() === "uciok", 10_000), spawnFailed]);
    } catch (err) {
      this.kill();
      throw err;
    } finally {
      this.lineHandlers.delete(idName);
    }
    this.send(`setoption name Threads value ${Math.max(1, Math.round(this.opts.threads))}`);
    this.send(`setoption name Hash value ${Math.max(1, Math.round(this.opts.hashMb))}`);
    await this.ready();
  }

  /**
   * Thinks about `fen` for `movetimeMs` (a fixed, short time). One at a time: calls are queued.
   * Throws when the position has no legal move (the explainer scores those itself) or the engine fails.
   */
  analyse(fen: string, movetimeMs: number): Promise<Analysis> {
    return this.enqueue(() => this.run(fen, movetimeMs));
  }

  private async run(fen: string, movetimeMs: number): Promise<Analysis> {
    await this.start();
    await this.ready();
    let lines: EngineLine[] = [];
    // The last score seen, even one without a line (a lost position at depth 0).
    let lastScore: { score: UciScore; depth: number } | null = null;
    const onInfo = (line: string) => {
      const info = parseInfo(line);
      if (!info || info.multipv !== 1) return;
      lines = keepLine(lines, info);
      if (info.score && !info.bound) lastScore = { score: info.score, depth: info.depth ?? 0 };
    };
    this.lineHandlers.add(onInfo);
    try {
      this.send(`position fen ${fen}`);
      this.send(`go movetime ${Math.max(10, Math.round(movetimeMs))}`);
      let line: string;
      try {
        line = await this.waitFor((l) => l.startsWith("bestmove"), movetimeMs + 3_000);
      } catch (err) {
        // Over time: ask it to stop, give it a moment, then restart it next time.
        this.send("stop");
        try {
          line = await this.waitFor((l) => l.startsWith("bestmove"), 1_000);
        } catch {
          this.kill();
          throw err instanceof Error ? err : new EngineError(String(err));
        }
      }
      const move = parseBestmove(line)?.move ?? null;
      const best = lines.find((l) => l.multipv === 1);
      const scored = best ? { score: best.score, depth: best.depth ?? 0 } : (lastScore as { score: UciScore; depth: number } | null);
      if (!move || !scored) throw new EngineError("Stockfish has no move in this position");
      const pv = best && best.pv[0] === move ? best.pv : [move];
      return { fen, white: toWhitePov(scored.score, sideOf(fen)), pv, depth: scored.depth };
    } finally {
      this.lineHandlers.delete(onInfo);
    }
  }

  async quit() {
    if (!this.proc) return;
    this.quitting = true;
    this.send("quit");
    const proc = this.proc;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        proc.kill();
        resolve();
      }, 1_000);
      proc.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  private ready() {
    this.send("isready");
    return this.waitFor((l) => l.trim() === "readyok", 10_000);
  }

  private send(cmd: string) {
    this.proc?.stdin.write(`${cmd}\n`);
  }

  private waitFor(match: (line: string) => boolean, timeoutMs: number): Promise<string> {
    if (!this.proc) return Promise.reject(new EngineError("Stockfish is not running"));
    return new Promise((resolve, reject) => {
      const w: Waiter = {
        match,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(w);
          reject(new EngineError(`Stockfish did not answer within ${timeoutMs} ms`));
        }, timeoutMs),
      };
      this.waiters.add(w);
    });
  }

  private failWaiters(err: Error) {
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      w.reject(err);
    }
    this.waiters.clear();
  }

  private kill() {
    const proc = this.proc;
    this.proc = null;
    this.failWaiters(new EngineError("Stockfish was restarted"));
    proc?.kill();
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }
}
