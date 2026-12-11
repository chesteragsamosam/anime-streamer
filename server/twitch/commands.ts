import type { GameView, Ratings, StreamState } from "../../shared/types";

/** A chatter running a command. */
export interface Chatter {
  id: string;
  login: string;
  displayName: string;
  /** Broadcaster or moderator: no per-user cooldown. */
  privileged: boolean;
  /** Where they typed it. Missing = Twitch. */
  platform?: "twitch" | "youtube";
  /** Their chat badges (subscriber, member, vip, moderator…), for the queue's tags. */
  badges?: readonly string[];
}

export type { Ratings } from "../../shared/types";

export interface CommandDeps {
  state(): StreamState;
  /** Puts the chatter in the viewer queue; returns the reply. */
  join(chatter: Chatter, lichessName: string | undefined): Promise<string>;
  /** Takes the chatter out of the queue; returns the reply. */
  leave(chatter: Chatter): string;
  /** Trixie's Lichess ratings, or null when Lichess can't be reached. */
  ratings(): Promise<Ratings | null>;
  /** The Stockfish explainer's !eval reply (server/explain), or null: then Patricia's number, as before. */
  explain?(): Promise<string | null>;
  /** Saves a viewer's !feedback for you (server/feedback.ts); returns her reply. */
  feedback?(chatter: Chatter, text: string): string;
}

const ALIASES: Record<string, string> = {
  challenge: "challenge",
  play: "challenge",
  join: "challenge",
  leave: "leave",
  queue: "queue",
  q: "queue",
  eval: "eval",
  rating: "rating",
  elo: "rating",
  record: "record",
  score: "record",
  game: "game",
  lichess: "lichess",
  feedback: "feedback",
  suggest: "feedback",
  suggestion: "feedback",
  idea: "feedback",
  help: "help",
  commands: "help",
};

export const HELP_TEXT =
  "Commands: !challenge <lichess name> to play Trixie · !queue · !leave · !game · !eval · !rating · !record · !lichess · !feedback <idea> to tell Trixie how to stream better";

/** "!Challenge  Foo" → { name: "challenge", args: ["Foo"] }. Unknown commands give null. */
export function parseCommand(text: string): { name: string; args: string[] } | null {
  const t = text.trim();
  if (!t.startsWith("!")) return null;
  const [head, ...args] = t.slice(1).split(/\s+/);
  const name = ALIASES[head?.toLowerCase() ?? ""];
  return name ? { name, args: args.filter(Boolean) } : null;
}

/**
 * A command answers at most once every `globalMs` for the whole chat, and once
 * every `userMs` per chatter (moderators skip the per-chatter wait).
 */
/**
 * Commands with their own gaps. !feedback has no chat-wide gap: two viewers writing at once
 * must both be heard (server/feedback.ts limits how many each one leaves).
 */
const OWN_GAPS: Record<string, { globalMs: number; userMs: number }> = {
  feedback: { globalMs: 0, userMs: 5_000 },
};

export class Cooldowns {
  private last = new Map<string, number>();

  constructor(
    private readonly globalMs = 3_000,
    private readonly userMs = 15_000,
  ) {}

  /** True (and the cooldown starts) if the command may run now. */
  take(command: string, chatter: Chatter, now = Date.now()): boolean {
    const g = `*:${command}`;
    const u = `${chatter.id}:${command}`;
    const gaps = OWN_GAPS[command] ?? { globalMs: this.globalMs, userMs: this.userMs };
    if (now - (this.last.get(g) ?? -Infinity) < gaps.globalMs) return false;
    if (!chatter.privileged && now - (this.last.get(u) ?? -Infinity) < gaps.userMs) return false;
    this.last.set(g, now);
    this.last.set(u, now);
    if (this.last.size > 2_000) this.prune(now);
    return true;
  }

  private prune(now: number) {
    for (const [k, t] of this.last) if (now - t > Math.max(this.globalMs, this.userMs)) this.last.delete(k);
  }
}

const isLive = (g: GameView | null): g is GameView => Boolean(g && (g.status === "started" || g.status === "created"));

export function evalText(g: GameView | null): string {
  if (!isLive(g)) return "No game right now. Type !challenge <lichess name> to play Trixie!";
  if (g.mate !== undefined && g.mate !== 0) {
    const side = g.mate > 0 ? "White" : "Black";
    return `Trixie's engine sees mate in ${Math.abs(g.mate)} for ${side}.`;
  }
  if (g.evalCp === undefined) return "Trixie hasn't looked at this position yet.";
  const pawns = g.evalCp / 100;
  const shown = `${pawns > 0 ? "+" : ""}${pawns.toFixed(2)}`;
  const who = Math.abs(g.evalCp) < 30 ? "about level" : `${pawns > 0 ? "White" : "Black"} is better`;
  return `Trixie's engine: ${shown} (${who}).`;
}

export function recordText(s: StreamState): string {
  const { wins, losses, draws } = s.record;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return `This stream: ${n(wins, "win", "wins")}, ${n(losses, "loss", "losses")}, ${n(draws, "draw", "draws")}.`;
}

const PERF_LABEL = { bullet: "Bullet", blitz: "Blitz", rapid: "Rapid", classical: "Classical" } as const;

export function ratingText(r: Ratings | null): string {
  if (!r) return "Couldn't reach Lichess just now, try again in a bit.";
  const parts = (Object.keys(PERF_LABEL) as (keyof typeof PERF_LABEL)[])
    .filter((k) => r[k] && (r[k]!.games ?? 1) > 0)
    .map((k) => `${PERF_LABEL[k]} ${r[k]!.rating}${r[k]!.prov ? "?" : ""}`);
  return parts.length ? `Trixie on Lichess: ${parts.join(" · ")}` : "Trixie has no rated games yet!";
}

export function queueText(s: StreamState, chatter?: Chatter): string {
  const q = s.viewerQueue;
  const bits: string[] = [];
  if (q.current) bits.push(`Up now: ${q.current.twitchName} (${q.current.lichessName})`);
  if (q.entries.length) {
    const shown = q.entries.slice(0, 5).map((e, i) => `${i + 1}. ${e.twitchName}`);
    const more = q.entries.length > 5 ? ` (+${q.entries.length - 5} more)` : "";
    bits.push(`In line: ${shown.join(", ")}${more}`);
    const mine = chatter ? q.entries.findIndex((e) => e.twitchUser === chatter.login) : -1;
    if (mine >= 5) bits.push(`you're #${mine + 1}`);
  }
  if (!bits.length) return q.settings.open ? "Nobody's waiting! Type !challenge <lichess name> to play Trixie." : "The queue is closed right now.";
  return bits.join(" · ");
}

/** Runs one command; returns the chat reply, or null to stay quiet. */
export async function runCommand(name: string, args: string[], chatter: Chatter, deps: CommandDeps): Promise<string | null> {
  const s = deps.state();
  switch (name) {
    case "help":
      return HELP_TEXT;
    case "challenge":
      return deps.join(chatter, args[0]);
    case "leave":
      return deps.leave(chatter);
    case "queue":
      return queueText(s, chatter);
    case "eval":
      return (await deps.explain?.().catch(() => null)) ?? evalText(s.game);
    case "record":
      return recordText(s);
    case "rating":
      return ratingText(await deps.ratings());
    case "game":
      return isLive(s.game) && s.game.url ? `Watch on Lichess: ${s.game.url}` : "No game right now. Type !challenge <lichess name> to play Trixie!";
    case "lichess":
      return s.bot.account ? `Trixie on Lichess: https://lichess.org/@/${s.bot.account}` : "Trixie isn't on Lichess right now.";
    case "feedback":
      return deps.feedback ? deps.feedback(chatter, args.join(" ")) : null;
    default:
      return null;
  }
}
