import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { Chess } from "chess.js";
import { keepLine, parseInfo, toWhitePov, type EngineLine } from "./uci";
import { judgeMove, liveEvalText, playUci, type ExplainLine, type MoveJudgement } from "./explain";

/**
 * Stockfish (or any strong UCI engine) beside Patricia, only to explain the game in words.
 * Patricia keeps choosing Trixie's moves; nothing from here ever reaches her search.
 *
 * It searches with a short fixed time, one thread and a small hash, so Patricia isn't slowed
 * down, and runs one search at a time (queued). A crash restarts it on the next request; any
 * failure just means no explanation (callers get null), never a stuck game.
 */

export interface ExplainerOptions {
  /** A Stockfish binary, or a stockfish.js file (run with this Node). */
  path: string;
  /** Time per search. */
  movetimeMs: number;
  threads: number;
  hashMb: number;
}

type Waiter = { match: (line: string) => boolean; resolve: (line: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

export class StockfishExplainer {
  name = "Stockfish";
  private proc: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private waiters = new Set<Waiter>();
  private lineHandlers = new Set<(line: string) => void>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: ExplainerOptions) {}

  private start(): Promise<void> {
    if (this.proc) return Promise.resolve();
    this.starting ??= this.boot().finally(() => (this.starting = null));
    return this.starting;
  }

  private async boot() {
    const js = /\.(c|m)?js$/i.test(this.opts.path);
    const proc = js
      ? spawn(process.execPath, [this.opts.path], { stdio: "pipe", windowsHide: true })
      : spawn(this.opts.path, [], { cwd: dirname(this.opts.path), stdio: "pipe", windowsHide: true });
    this.proc = proc;
    const spawnFailed = new Promise<never>((_, reject) => proc.once("error", (err) => reject(new Error(`Could not start Stockfish: ${err.message}`))));
    spawnFailed.catch(() => {});
    proc.once("exit", () => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.failWaiters(new Error("Stockfish exited"));
    });
    proc.stdin.on("error", () => {});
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
      await Promise.race([this.waitFor((l) => l.trim() === "uciok", 15_000), spawnFailed]);
    } catch (err) {
      this.kill();
      throw err;
    } finally {
      this.lineHandlers.delete(idName);
    }
    this.send(`setoption name Threads value ${this.opts.threads}`);
    this.send(`setoption name Hash value ${this.opts.hashMb}`);
    await this.ready();
  }

  /**
   * Stockfish's top `multiPv` lines for a FEN, scores from White's point of view.
   * Empty when the position is already over.
   */
  analyse(fen: string, multiPv = 1): Promise<ExplainLine[]> {
    return this.enqueue(async () => {
      const chess = new Chess(fen);
      if (chess.isGameOver()) return [];
      await this.start();
      this.send(`setoption name MultiPV value ${multiPv}`);
      await this.ready();
      let lines: EngineLine[] = [];
      const onInfo = (line: string) => {
        const info = parseInfo(line);
        if (info) lines = keepLine(lines, info);
      };
      this.lineHandlers.add(onInfo);
      try {
        this.send(`position fen ${fen}`);
        this.send(`go movetime ${this.opts.movetimeMs}`);
        await this.waitFor((l) => l.startsWith("bestmove"), this.opts.movetimeMs + 10_000);
      } catch (err) {
        this.kill();
        throw err;
      } finally {
        this.lineHandlers.delete(onInfo);
      }
      const side = chess.turn() === "w" ? "white" : "black";
      return lines.map((l) => {
        const s = toWhitePov(l.score, side);
        return { multipv: l.multipv, depth: l.depth, pv: l.pv, score: "cp" in s ? { cp: s.cp } : { mate: s.mate } };
      });
    });
  }

  /** The !eval answer for a live game (no moves named), or null if Stockfish can't answer. */
  async evalText(fen: string): Promise<string | null> {
    try {
      const [best] = await this.analyse(fen, 1);
      return best ? liveEvalText(fen, best) : null;
    } catch {
      return null;
    }
  }

  /**
   * Judges a move already played. `live` keeps the next move out of the words (fair play).
   * Null if Stockfish can't answer.
   */
  async judge(fenBefore: string, move: string, opts: { live: boolean }): Promise<MoveJudgement | null> {
    try {
      const before = await this.analyse(fenBefore, 2);
      if (!before.length) return null;
      const after = await this.analyse(playUci(fenBefore, [move], 1).chess.fen(), 1);
      return judgeMove(fenBefore, move, before, after, opts);
    } catch {
      return null;
    }
  }

  async quit() {
    const proc = this.proc;
    if (!proc) return;
    this.send("quit");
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
    return this.waitFor((l) => l.trim() === "readyok", 15_000);
  }

  private send(cmd: string) {
    this.proc?.stdin.write(`${cmd}\n`);
  }

  private waitFor(match: (line: string) => boolean, timeoutMs: number): Promise<string> {
    if (!this.proc) return Promise.reject(new Error("Stockfish is not running"));
    return new Promise((resolve, reject) => {
      const w: Waiter = {
        match,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(w);
          reject(new Error(`Stockfish did not answer within ${timeoutMs} ms`));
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
    this.failWaiters(new Error("Stockfish was restarted"));
    proc?.kill();
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }
}
