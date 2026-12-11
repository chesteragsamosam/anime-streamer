import { randomUUID } from "node:crypto";
import type { QueueRole, ViewerQueueEntry, ViewerQueueSettings, ViewerQueueView } from "../../shared/types";
import { formatClock, isValidChallengeLimit } from "./challenge-policy";

/** "@name" for a chat mention; YouTube display names already start with "@". */
export const mention = (name: string) => (name.startsWith("@") ? name : `@${name}`);

export const QUEUE_MAX = 30;
/** After a game ends, wait this long before challenging the next viewer, so the result can sink in. */
export const BREAK_MS = 15_000;
const TICK_MS = 3_000;

const LICHESS_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/;

export type ChallengeOutcome =
  | { outcome: "accepted" }
  | { outcome: "declined"; reason?: string }
  | { outcome: "no answer" }
  | { outcome: "error"; reason: string };

export type LookupResult = { ok: true; name: string } | { ok: false; reason: string };

export interface QueueChatter {
  login: string;
  displayName: string;
  /** Twitch user id (for the follower check). */
  id?: string;
  /** Where they typed !challenge. Missing = Twitch. */
  platform?: "twitch" | "youtube";
  badges?: readonly string[];
}

/** A challenge someone sent Trixie straight on Lichess, waiting for its turn. */
export interface IncomingChallenge {
  id: string;
  /** Lichess user id (lowercase). */
  userId: string;
  /** Lichess name as shown. */
  name: string;
}

export interface ViewerQueueDeps {
  /** Lichess is connected and Trixie has no game, no challenge out and nothing waiting for the admin. */
  isIdle(): boolean;
  /** Epoch ms the last game ended; 0 if none yet. */
  lastGameEndedAt(): number;
  /** Checks the account exists and is open. Throws when Lichess can't be reached. */
  lookup(name: string): Promise<LookupResult>;
  /** Names Trixie never challenges (the bot settings' block list), lowercase. */
  blocked(): readonly string[];
  /** Sends the challenge and waits for an answer. `onCreated` gets the challenge's page. */
  challenge(
    name: string,
    opts: { limitSec: number; incrementSec: number; rated: boolean; waitMs: number },
    onCreated: (url: string) => void,
  ): Promise<ChallengeOutcome>;
  /** Accepts a challenge sent on Lichess (a Lichess entry's turn). "error" when it's gone. */
  acceptIncoming?(challengeId: string): Promise<ChallengeOutcome>;
  /** The tag for someone joining from chat (Viewer, Follower, Gifter, Sub, Member). Default: viewer. */
  roleOf?(who: QueueChatter): Promise<QueueRole>;
  /** Writes to Twitch chat. */
  say(text: string): void;
  publish(view: ViewerQueueView): void;
  log(level: "info" | "warn", message: string): void;
  now?(): number;
}

export function parseQueueSettings(
  input: unknown,
  current: ViewerQueueSettings,
): { ok: true; settings: ViewerQueueSettings } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "no settings" };
  const s = { ...current, ...(input as Partial<ViewerQueueSettings>) };
  if (typeof s.auto !== "boolean" || typeof s.open !== "boolean" || typeof s.rated !== "boolean") return { ok: false, error: "bad switch" };
  if (!isValidChallengeLimit(s.limitSec)) return { ok: false, error: `Lichess doesn't allow a ${s.limitSec}s starting time` };
  if (!Number.isInteger(s.incrementSec) || s.incrementSec < 0 || s.incrementSec > 180) return { ok: false, error: "Increment must be 0–180 seconds" };
  if (s.limitSec + 40 * s.incrementSec < 29) return { ok: false, error: "That's UltraBullet, which Lichess doesn't allow for bots" };
  if (!Number.isInteger(s.waitSec) || s.waitSec < 20 || s.waitSec > 300) return { ok: false, error: "Time to accept must be 20–300 seconds" };
  return {
    ok: true,
    settings: { auto: s.auto, open: s.open, limitSec: s.limitSec, incrementSec: s.incrementSec, rated: s.rated, waitSec: s.waitSec },
  };
}

/**
 * Viewers who typed !challenge, in order. When Trixie is free (and auto is on,
 * or the admin presses Next) the first one gets a challenge on Lichess and a
 * mention in chat; if they don't take it in time, the next one is up.
 */
export class ViewerQueue {
  private entries: ViewerQueueEntry[] = [];
  private current: ViewerQueueView["current"] = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private settings: ViewerQueueSettings,
    private readonly deps: ViewerQueueDeps,
  ) {}

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  get view(): ViewerQueueView {
    return { entries: [...this.entries], settings: { ...this.settings }, current: this.current ? { ...this.current } : null };
  }

  start() {
    this.timer ??= setInterval(() => this.tick(), TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private publish() {
    this.deps.publish(this.view);
  }

  private position(login: string) {
    return this.entries.findIndex((e) => e.twitchUser === login) + 1;
  }

  /** !challenge <name>. Returns the reply for chat. */
  async join(who: QueueChatter, rawName: string | undefined): Promise<string> {
    const at = mention(who.displayName);
    if (!this.settings.open) return `${at} the queue is closed right now.`;
    if (this.current?.twitchUser === who.login) return `${at} you're up right now! Check Lichess for Trixie's challenge.`;
    const name = rawName?.trim().replace(/^@/, "");
    if (!name) {
      const pos = this.position(who.login);
      if (pos) return `${at} you're #${pos} in line as ${this.entries[pos - 1].lichessName}.`;
      return `${at} type !challenge <your Lichess username> to get in line.`;
    }
    if (!LICHESS_NAME.test(name)) return `${at} "${name.slice(0, 30)}" doesn't look like a Lichess username.`;
    if (this.deps.blocked().includes(name.toLowerCase())) return `${at} Trixie can't play that account.`;

    // A Lichess challenger waiting under this name isn't "taken": typing it links them (below).
    const taken = (n: string) =>
      this.entries.find((e) => e.lichessName.toLowerCase() === n.toLowerCase() && e.twitchUser !== who.login && e.source !== "lichess");
    if (taken(name)) return `${at} ${name} is already in line.`;
    const mine = this.entries.find((e) => e.twitchUser === who.login);
    if (mine?.lichessName.toLowerCase() === name.toLowerCase()) return `${at} you're already #${this.position(who.login)} in line.`;
    if (!mine && this.entries.length >= QUEUE_MAX) return `${at} the queue is full right now, try again after a few games.`;

    let canonical = name;
    try {
      const found = await this.deps.lookup(name);
      if (!found.ok) return `${at} ${found.reason}`;
      canonical = found.name;
    } catch {
      // Lichess unreachable: take the name as typed; a typo fails at challenge time.
    }

    // Things may have changed while Lichess answered.
    if (taken(canonical)) return `${at} ${canonical} is already in line.`;
    if (this.current?.twitchUser === who.login) return `${at} you're up right now! Check Lichess for Trixie's challenge.`;
    const existing = this.entries.find((e) => e.twitchUser === who.login);
    if (existing) {
      existing.lichessName = canonical;
      this.publish();
      return `${at} updated: you're #${this.position(who.login)} in line as ${canonical}.`;
    }
    const role = await this.roleOf(who);
    const tags = { source: who.platform ?? ("twitch" as const), role };
    // They already challenged her on Lichess and are waiting as "Anonymous": now we know who they are.
    const fromLichess = this.entries.find((e) => e.source === "lichess" && e.lichessName.toLowerCase() === canonical.toLowerCase());
    if (fromLichess) {
      Object.assign(fromLichess, { twitchUser: who.login, twitchName: who.displayName, ...tags });
      this.publish();
      return `${at} you're #${this.position(who.login)} in line as ${fromLichess.lichessName} (your Lichess challenge is waiting).`;
    }
    if (this.entries.length >= QUEUE_MAX) return `${at} the queue is full right now, try again after a few games.`;
    this.entries.push({ id: randomUUID(), twitchUser: who.login, twitchName: who.displayName, lichessName: canonical, at: this.now(), ...tags });
    this.publish();
    const pos = this.position(who.login);
    const soon = pos === 1 && !this.current && this.settings.auto && this.deps.isIdle();
    queueMicrotask(() => this.tick());
    return `${at} you're #${pos} in line as ${canonical}.${soon ? " Get ready, a challenge is coming!" : ` Trixie plays ${this.label()}.`}`;
  }

  private async roleOf(who: QueueChatter): Promise<QueueRole> {
    try {
      return (await this.deps.roleOf?.(who)) ?? "viewer";
    } catch {
      return "viewer";
    }
  }

  /**
   * Someone challenged her straight on Lichess while she's busy (or people are waiting): they get
   * in line. If they're already in line from chat under that Lichess name, their spot keeps their
   * chat tags and this challenge is accepted when it's their turn. Returns false when the line is full.
   */
  addLichess(c: IncomingChallenge): boolean {
    const key = c.name.toLowerCase();
    const linked = this.entries.find((e) => e.lichessName.toLowerCase() === key);
    if (linked) {
      linked.challengeId = c.id;
      this.publish();
      return true;
    }
    if (this.entries.length >= QUEUE_MAX) return false;
    this.entries.push({
      id: randomUUID(),
      twitchUser: `lichess:${c.userId}`,
      twitchName: c.name,
      lichessName: c.name,
      at: this.now(),
      source: "lichess",
      role: "anonymous",
      challengeId: c.id,
    });
    this.publish();
    queueMicrotask(() => this.tick());
    return true;
  }

  /** Their Lichess challenge was withdrawn: a Lichess-only spot goes; a chat spot stays (she'll challenge them). */
  removeChallenge(challengeId: string): boolean {
    const e = this.entries.find((x) => x.challengeId === challengeId);
    if (!e) return false;
    if (e.source === "lichess") this.entries = this.entries.filter((x) => x !== e);
    else delete e.challengeId;
    this.publish();
    return true;
  }

  /** Is this Lichess challenge waiting in line? */
  hasChallenge(challengeId: string) {
    return this.entries.some((e) => e.challengeId === challengeId);
  }

  /** !leave. */
  leave(who: QueueChatter): string {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.twitchUser !== who.login);
    if (this.entries.length === before) return `${mention(who.displayName)} you're not in line.`;
    this.publish();
    return `${mention(who.displayName)} you're out of the line.`;
  }

  remove(id: string) {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.id !== id);
    if (this.entries.length !== before) this.publish();
  }

  clear() {
    this.entries = [];
    this.publish();
  }

  /** Returns an error message, or null when saved. */
  updateSettings(input: unknown): string | null {
    const r = parseQueueSettings(input, this.settings);
    if (!r.ok) {
      this.publish(); // resync the dashboard with what's in effect
      return r.error;
    }
    this.settings = r.settings;
    this.publish();
    queueMicrotask(() => this.tick());
    return null;
  }

  private label() {
    return `${this.settings.rated ? "rated" : "casual"} ${formatClock(this.settings.limitSec, this.settings.incrementSec)}`;
  }

  /** Auto mode: challenge the next viewer once Trixie is free and the post-game break is over. */
  tick() {
    if (!this.settings.auto || this.current || !this.entries.length) return;
    if (!this.deps.isIdle()) return;
    if (this.now() - this.deps.lastGameEndedAt() < BREAK_MS) return;
    void this.next();
  }

  /** Challenges the first viewer in line. Returns why not, if it can't. */
  async next(): Promise<string | null> {
    if (this.current) return `Already waiting on ${this.current.lichessName}`;
    if (!this.entries.length) return "Nobody is in line";
    if (!this.deps.isIdle()) return "Trixie is busy (a game, a challenge out, one waiting for you, or she's still talking about the last game)";

    const entry = this.entries.shift()!;
    if (entry.challengeId && this.deps.acceptIncoming) return this.acceptTurn(entry, entry.challengeId);
    const { limitSec, incrementSec, rated, waitSec } = this.settings;
    this.current = { ...entry, until: this.now() + waitSec * 1000 };
    this.publish();
    const at = mention(entry.twitchName);
    const label = this.label();
    this.deps.log("info", `Challenging ${entry.lichessName} (${entry.twitchName} on ${entry.source === "youtube" ? "YouTube" : "Twitch"}) to a ${label}`);

    let result: ChallengeOutcome;
    try {
      result = await this.deps.challenge(entry.lichessName, { limitSec, incrementSec, rated, waitMs: waitSec * 1000 }, (url) => {
        if (this.current?.id !== entry.id) return;
        this.current = { ...this.current, challengeUrl: url };
        this.publish();
        this.deps.say(`${at} you're up! Accept Trixie's ${label} challenge on Lichess within ${waitSec}s: ${url}`);
      });
    } catch (err) {
      result = { outcome: "error", reason: err instanceof Error ? err.message : String(err) };
    }
    this.current = null;
    this.publish();

    switch (result.outcome) {
      case "accepted":
        this.deps.say(`${at} accepted, game on! Good luck against Trixie.`);
        break;
      case "declined":
        this.deps.say(`${at} declined the challenge. Next!`);
        break;
      case "no answer":
        this.deps.say(`${at} didn't accept in time. Type !challenge ${entry.lichessName} to get back in line.`);
        break;
      case "error":
        this.deps.say(`${at} Trixie couldn't challenge ${entry.lichessName}: ${result.reason.slice(0, 120)}`);
        break;
    }
    const why = "reason" in result && result.reason ? ` (${result.reason})` : "";
    this.deps.log("info", `Viewer queue: ${entry.lichessName} → ${result.outcome}${why}`);
    if (result.outcome !== "accepted") setTimeout(() => this.tick(), 2_000).unref?.();
    return null;
  }

  /** A spot with a Lichess challenge waiting: accept it. If it's gone, the next one is up. */
  private async acceptTurn(entry: ViewerQueueEntry, challengeId: string): Promise<null> {
    this.current = { ...entry, until: this.now() + 15_000, challengeUrl: `https://lichess.org/${challengeId}` };
    this.publish();
    let result: ChallengeOutcome;
    try {
      result = await this.deps.acceptIncoming!(challengeId);
    } catch (err) {
      result = { outcome: "error", reason: err instanceof Error ? err.message : String(err) };
    }
    this.current = null;
    this.publish();
    const who = entry.source === "lichess" ? `${entry.lichessName} (from Lichess)` : mention(entry.twitchName);
    if (result.outcome === "accepted") this.deps.say(`${who} is up, game on! Good luck against Trixie.`);
    const why = "reason" in result && result.reason ? ` (${result.reason})` : "";
    this.deps.log("info", `Viewer queue: accepting ${entry.lichessName}'s Lichess challenge → ${result.outcome}${why}`);
    if (result.outcome !== "accepted") setTimeout(() => this.tick(), 2_000).unref?.();
    return null;
  }

}
