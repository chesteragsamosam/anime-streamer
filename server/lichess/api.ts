import type { DeclineReason } from "./types";

const BASE = "https://lichess.org";
/** Lichess asks API clients to identify themselves. Generic on purpose: no personal details. */
const USER_AGENT = "trixie-anime-streamer/0.1 (Lichess bot client)";
/** Lichess: "waiting one minute before retrying will be sufficient" after a 429. */
const RATE_LIMIT_PAUSE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

export class LichessHttpError extends Error {
  /** Lichess's own explanation (`{"error": …}`), when it sent one. */
  readonly detail?: string;

  constructor(
    readonly status: number,
    readonly path: string,
    body: string,
  ) {
    super(`Lichess ${status} on ${path}${body ? `: ${body.slice(0, 200)}` : ""}`);
    this.name = "LichessHttpError";
    try {
      const parsed = JSON.parse(body) as { error?: unknown };
      if (typeof parsed.error === "string") this.detail = parsed.error;
      else if (parsed.error && typeof parsed.error === "object") this.detail = Object.values(parsed.error).flat().join(" ");
    } catch {
      // not JSON
    }
  }
}

export interface PerfStat {
  games: number;
  rating: number;
  prov?: boolean;
}

export interface PublicUser {
  id: string;
  username: string;
  title?: string;
  disabled?: boolean;
  tosViolation?: boolean;
  perfs?: Partial<Record<string, PerfStat>>;
  createdAt?: number;
  count?: { all?: number };
  profile?: { flag?: string; country?: string; bio?: string };
}

/** One game from the game export (only the fields the head-to-head count needs). */
export interface ExportedGame {
  id: string;
  status: string;
  winner?: "white" | "black";
  players: { white: { user?: { id: string } }; black: { user?: { id: string } } };
}

export interface Account {
  id: string;
  username: string;
  title?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Lichess REST + streaming client for a BOT account.
 * Regular requests run one at a time ("Only make one request at a time");
 * long-lived NDJSON streams are opened separately.
 */
export class LichessApi {
  private queue: Promise<unknown> = Promise.resolve();
  private pausedUntil = 0;

  constructor(
    private readonly token: string,
    private readonly base = BASE,
  ) {}

  private headers(extra: Record<string, string> = {}) {
    return { Authorization: `Bearer ${this.token}`, "User-Agent": USER_AGENT, ...extra };
  }

  private async check(res: Response, path: string) {
    if (res.status === 429) this.pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
    if (!res.ok) throw new LichessHttpError(res.status, path, await res.text().catch(() => ""));
  }

  /** `ndjson`: the answer is one JSON object a line (an export), returned as an array. */
  private request<T>(method: "GET" | "POST", path: string, form?: Record<string, string>, ndjson = false): Promise<T> {
    const job = async () => {
      const wait = this.pausedUntil - Date.now();
      if (wait > 0) await sleep(wait);
      const res = await fetch(this.base + path, {
        method,
        headers: this.headers({
          ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
          ...(ndjson ? { Accept: "application/x-ndjson" } : {}),
        }),
        body: form ? new URLSearchParams(form).toString() : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      await this.check(res, path);
      const text = await res.text();
      if (ndjson) return text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) as T;
      return (text ? JSON.parse(text) : {}) as T;
    };
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Opens an NDJSON stream. Not queued: streams stay open for a long time. */
  async stream(path: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const wait = this.pausedUntil - Date.now();
    if (wait > 0) await sleep(wait);
    const res = await fetch(this.base + path, { headers: this.headers({ Accept: "application/x-ndjson" }), signal });
    await this.check(res, path);
    if (!res.body) throw new LichessHttpError(res.status, path, "empty body");
    return res.body;
  }

  /** POSTs a form and keeps the response open as an NDJSON stream. */
  async streamPost(path: string, form: Record<string, string>, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const wait = this.pausedUntil - Date.now();
    if (wait > 0) await sleep(wait);
    const res = await fetch(this.base + path, {
      method: "POST",
      headers: this.headers({ "Content-Type": "application/x-www-form-urlencoded", Accept: "application/x-ndjson" }),
      body: new URLSearchParams(form).toString(),
      signal,
    });
    await this.check(res, path);
    if (!res.body) throw new LichessHttpError(res.status, path, "empty body");
    return res.body;
  }

  get rateLimitedForMs() {
    return Math.max(0, this.pausedUntil - Date.now());
  }

  account() {
    return this.request<Account>("GET", "/api/account");
  }

  acceptChallenge(id: string) {
    return this.request("POST", `/api/challenge/${encodeURIComponent(id)}/accept`);
  }

  declineChallenge(id: string, reason: DeclineReason) {
    return this.request("POST", `/api/challenge/${encodeURIComponent(id)}/decline`, { reason });
  }

  /** Plays a move. `offeringDraw` offers a draw with it (or accepts the opponent's). */
  move(gameId: string, uci: string, offeringDraw = false) {
    const q = offeringDraw ? "?offeringDraw=true" : "";
    return this.request("POST", `/api/bot/game/${encodeURIComponent(gameId)}/move/${encodeURIComponent(uci)}${q}`);
  }

  resign(gameId: string) {
    return this.request("POST", `/api/bot/game/${encodeURIComponent(gameId)}/resign`);
  }

  /** The games this account is in right now (to pick them up again after a restart or reconnect). */
  playing() {
    return this.request<{ nowPlaying?: { gameId: string }[] }>("GET", "/api/account/playing");
  }

  abort(gameId: string) {
    return this.request("POST", `/api/bot/game/${encodeURIComponent(gameId)}/abort`);
  }

  /** Offer or accept a draw (true), or decline the opponent's offer (false). */
  draw(gameId: string, accept: boolean) {
    return this.request("POST", `/api/bot/game/${encodeURIComponent(gameId)}/draw/${accept ? "yes" : "no"}`);
  }

  /** Accept (true) or decline (false) the opponent's takeback request. */
  takeback(gameId: string, accept: boolean) {
    return this.request("POST", `/api/bot/game/${encodeURIComponent(gameId)}/takeback/${accept ? "yes" : "no"}`);
  }

  chat(gameId: string, text: string, room: "player" | "spectator" = "player") {
    return this.request("POST", `/api/bot/game/${encodeURIComponent(gameId)}/chat`, { room, text });
  }

  /**
   * Challenges a user and keeps the challenge open for as long as the returned
   * stream is read; aborting `signal` withdraws it. Lichess ends the stream with
   * `{"done":"accepted"|"declined"|"canceled"}`.
   */
  challengeUserAndWait(
    username: string,
    opts: { limitSec: number; incrementSec: number; rated: boolean; color: "random" | "white" | "black" },
    signal: AbortSignal,
  ) {
    return this.streamPost(
      `/api/challenge/${encodeURIComponent(username)}`,
      {
        "clock.limit": String(opts.limitSec),
        "clock.increment": String(opts.incrementSec),
        rated: String(opts.rated),
        color: opts.color,
        variant: "standard",
        keepAliveStream: "true",
      },
      signal,
    );
  }

  /** Public profile. Throws LichessHttpError 404 when there's no such user. */
  user(username: string) {
    return this.request<PublicUser>("GET", `/api/user/${encodeURIComponent(username)}`);
  }

  /**
   * `user`'s finished games against `opponent`, newest first, at most `max` (the export streams
   * NDJSON; without moves or clocks each game is a short line).
   */
  gamesVs(user: string, opponent: string, max = 500) {
    const q = new URLSearchParams({ vs: opponent, max: String(max), finished: "true", ongoing: "false", moves: "false", tags: "false", clocks: "false", evals: "false", opening: "false" });
    return this.request<ExportedGame[]>("GET", `/api/games/user/${encodeURIComponent(user)}?${q}`, undefined, true);
  }

  claimVictory(gameId: string) {
    return this.request("POST", `/api/bot/game/${encodeURIComponent(gameId)}/claim-victory`);
  }

  /** Casual game against Lichess's built-in AI. `limitSec`/`incrementSec` in seconds. */
  challengeAi(level: number, limitSec: number, incrementSec: number) {
    return this.request<{ id: string }>("POST", "/api/challenge/ai", {
      level: String(level),
      "clock.limit": String(limitSec),
      "clock.increment": String(incrementSec),
      color: "random",
    });
  }
}
