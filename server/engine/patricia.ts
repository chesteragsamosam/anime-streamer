import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { goCommand, keepLine, parseBestmove, parseInfo, positionCommand, type EngineLine, type UciClock, type UciScore } from "./uci";

export interface EngineOptions {
  path: string;
  threads: number;
  hashMb: number;
  skillLevel: number;
  /** Time the engine keeps back per move for lag between it and Lichess (UCI Move_Overhead). */
  moveOverheadMs: number;
  /** Called when the process exits on its own (crash). It restarts on the next search. */
  onExit?: (code: number | null) => void;
}

export interface SearchRequest {
  /** "startpos" / undefined, or a FEN. */
  initialFen?: string;
  /** UCI moves from the initial position (castling as e1g1). */
  moves: readonly string[];
  /** The real clocks; the engine decides how long to think from them. */
  clock: UciClock;
}

export interface SearchResult {
  /** null if the engine has no legal move (mate / stalemate). */
  move: string | null;
  /** From the side to move's point of view. */
  score?: UciScore;
  depth?: number;
  /**
   * Every candidate line the engine finished, best first: one at full strength, up to five
   * in Patricia's weakened mode (which then plays one of them, not always the first).
   */
  lines?: EngineLine[];
}

/** Whose turn it is in the searched position. */
function sideToMove(req: SearchRequest): "white" | "black" {
  const fenTurn = req.initialFen && req.initialFen !== "startpos" ? req.initialFen.split(" ")[1] : "w";
  const startsWhite = fenTurn !== "b";
  return (req.moves.length % 2 === 0) === startsWhite ? "white" : "black";
}

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineError";
  }
}

type Waiter = { match: (line: string) => boolean; resolve: (line: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/**
 * Patricia (or any UCI engine) as a child process. One search at a time:
 * calls are queued, so callers can't interleave commands.
 */
export class PatriciaEngine {
  name = "Patricia";
  private proc: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private waiters = new Set<Waiter>();
  private lineHandlers = new Set<(line: string) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private skillLevel: number;
  private skillApplied: number | null = null;
  private quitting = false;

  constructor(private readonly opts: EngineOptions) {
    this.skillLevel = opts.skillLevel;
  }

  get running() {
    return this.proc !== null;
  }

  get skill() {
    return this.skillLevel;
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
      proc.once("error", (err) => reject(new EngineError(`Could not start the engine: ${err.message}`)));
    });
    spawnFailed.catch(() => {}); // only awaited during the handshake; don't crash on a late error
    proc.once("exit", (code) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.skillApplied = null;
      this.failWaiters(new EngineError(`Engine exited (code ${code ?? "?"})`));
      if (!this.quitting) this.opts.onExit?.(code);
    });
    proc.stdin.on("error", () => {}); // EPIPE after a crash; the exit handler reports it.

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

    this.send(`setoption name Threads value ${this.opts.threads}`);
    this.send(`setoption name Hash value ${this.opts.hashMb}`);
    this.send(`setoption name Move_Overhead value ${this.opts.moveOverheadMs}`);
    await this.applySkill();
    await this.ready();
  }

  /** Sets the strength; takes effect from the next search. */
  setSkill(level: number) {
    this.skillLevel = Math.min(21, Math.max(1, Math.round(level)));
  }

  private async applySkill() {
    if (this.skillApplied === this.skillLevel) return;
    this.send(`setoption name Skill_Level value ${this.skillLevel}`);
    this.skillApplied = this.skillLevel;
  }

  /** Tells the engine a new game starts (clears its hash table). */
  newGame(): Promise<void> {
    return this.enqueue(async () => {
      await this.start();
      this.send("ucinewgame");
      await this.ready();
    });
  }

  /** Finds a move. Queued behind any search already running. */
  search(req: SearchRequest): Promise<SearchResult> {
    return this.enqueue(() => this.runSearch(req));
  }

  private async runSearch(req: SearchRequest): Promise<SearchResult> {
    await this.start();
    await this.applySkill();
    await this.ready();

    let best: { score?: UciScore; depth?: number } = {};
    let bounded: { score?: UciScore; depth?: number } = {};
    let lines: EngineLine[] = [];
    const onInfo = (line: string) => {
      const info = parseInfo(line);
      if (!info) return;
      lines = keepLine(lines, info);
      if (info.multipv !== 1 || !info.score) return;
      // Prefer exact scores; aspiration fail lines only carry a bound.
      if (info.bound) bounded = { score: info.score, depth: info.depth };
      else best = { score: info.score, depth: info.depth };
    };
    this.lineHandlers.add(onInfo);
    try {
      this.send(positionCommand(req.initialFen, req.moves));
      this.send(goCommand(req.clock));
      // The engine never uses more than the side to move's clock; past that (plus slack) it has hung.
      const ownClock = sideToMove(req) === "white" ? req.clock.wtime : req.clock.btime;
      let line: string;
      try {
        line = await this.waitFor((l) => l.startsWith("bestmove"), ownClock + 10_000);
      } catch (err) {
        // Over time: ask it to stop, give it a moment, then restart it.
        this.send("stop");
        try {
          line = await this.waitFor((l) => l.startsWith("bestmove"), 2_000);
        } catch {
          this.kill();
          throw err instanceof Error ? err : new EngineError(String(err));
        }
      }
      const move = parseBestmove(line)?.move ?? null;
      const pick = best.score ? best : bounded;
      return { move, score: pick.score, depth: pick.depth, lines };
    } finally {
      this.lineHandlers.delete(onInfo);
    }
  }

  /** Interrupts the current search; it still answers with a bestmove. */
  stop() {
    if (this.proc) this.send("stop");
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
    if (!this.proc) return Promise.reject(new EngineError("Engine is not running"));
    return new Promise((resolve, reject) => {
      const w: Waiter = {
        match,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(w);
          reject(new EngineError(`Engine did not answer within ${timeoutMs} ms`));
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
    this.skillApplied = null;
    this.failWaiters(new EngineError("Engine was restarted"));
    proc?.kill();
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }
}
