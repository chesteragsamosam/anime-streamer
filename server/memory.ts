import { Chess } from "chess.js";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { GameView, ChatMessage, ChatPlatform, SessionGame, SpeechSource, SpeechWriter } from "../shared/types";
import {
  friendStatus,
  type FriendStatus,
  type MemoryEdit,
  type MemoryEndResult,
  type MemoryView,
  type OpponentRecord,
  type StreamDiary,
  type SupportEvent,
  type ViewerRecord,
} from "../shared/memory";

export const MEMORY_PATH = resolve(process.cwd(), "data/memory.json");
export const STREAM_LOG_PATH = resolve(process.cwd(), "data/current-stream.json");

/** Quiet this long and the stream is over: the next chat, game or start-up begins a new one. */
export const STREAM_GAP_MS = 3 * 60 * 60_000;
const MAX_LOG_CHAT = 1500;
const MAX_LOG_EVENTS = 500;
const MAX_LOG_SAID = 500;
const MAX_TEXT = 300;
const MAX_DIARY = 200;
export const MAX_NOTE = 500;
export const MAX_STORY = 3000;
const SAVE_DELAY_MS = 3000;
const VIEW_DELAY_MS = 1000;
/** The Memory tab lists the viewers seen most recently. */
const VIEW_VIEWERS = 500;
const VIEW_OPPONENTS = 200;

/** One chat message, as this stream's log keeps it. */
export interface LoggedChat {
  id: string;
  /** The viewer's key (see viewerKey). */
  key: string;
  name: string;
  text: string;
  at: number;
}

/** A line she said on stream, as this stream's log keeps it. */
export interface SaidLine {
  at: number;
  /** As shown in the subtitle (no audio tags). */
  text: string;
  source: SpeechSource;
  writer?: SpeechWriter;
  /** The chat message it answered, and its viewer's key when she knows it. */
  replyTo?: { id: string; name: string; key?: string };
}

/** Everything that happened this stream (data/current-stream.json), so a restart loses nothing. */
export interface StreamLog {
  id: string;
  startedAt: number;
  lastActivity: number;
  /** Newest first. */
  games: SessionGame[];
  /** Oldest first: the latest MAX_LOG_CHAT messages. */
  chat: LoggedChat[];
  events: SupportEvent[];
  /** Viewers who showed up (chatted or supported), by key, in order of arrival. */
  seen: string[];
  /** Viewers whose first stream with her this is. */
  newFriends: string[];
  /** Every message, also those that fell out of the log. */
  messages: number;
  /** What she said on stream, oldest first: the latest MAX_LOG_SAID lines. */
  said: SaidLine[];
  /** Every line she said, also those that fell out of the log. */
  lines: number;
  /** Ids of the chat messages she answered (a reply of hers was said), oldest first. */
  answered: string[];
  /**
   * She has read chat up to here: the moment Gemini last wrote a line she used, with the chat it
   * saw. Later messages nobody answered are unread.
   */
  readAt: number;
}

/** data/memory.json: what she remembers across streams. */
interface MemoryFile {
  version: 1;
  story: string;
  viewers: Record<string, ViewerRecord>;
  /** By lower-case Lichess name. */
  opponents: Record<string, OpponentRecord>;
  /** Newest first. */
  diary: StreamDiary[];
  /** Finished streams whose diary entry isn't written yet (kept so a crash doesn't lose them). */
  pending: StreamLog[];
}

/** What the prompt builder (brain/knowledge.ts) reads. */
export interface Recall {
  story: string;
  /** Newest first. */
  diary: readonly StreamDiary[];
  startedAt: number;
  /** Viewers here this stream, the most familiar first. */
  here: readonly (ViewerRecord & { status: FriendStatus })[];
  /** Long-time friends and supporters who haven't shown up this stream. */
  friends: readonly (ViewerRecord & { status: FriendStatus })[];
  /** This stream's chat, oldest first. */
  chat: readonly LoggedChat[];
  /** This stream's follows, subs, gifts and raids, oldest first. */
  events: readonly SupportEvent[];
  /** What she said this stream, oldest first. */
  said: readonly SaidLine[];
  /** The chat messages she answered this stream, by id. */
  answered: ReadonlySet<string>;
  /** Chat after this she hasn't read yet (see StreamLog.readAt). */
  readAt: number;
  opponent(name: string): OpponentRecord | undefined;
}

/** Writes a diary entry in her voice from the facts, and her story so far with it. Throws on failure. */
export interface DiaryWriter {
  write(input: { facts: string; story: string }): Promise<{ diary: string; story?: string }>;
}

export interface MemoryDeps {
  paths?: { memory: string; stream: string };
  now?: () => number;
  writer?: DiaryWriter | null;
  /** The stream's games, newest first: when a stream starts over or carries on after a restart. */
  sessionGames?: (games: SessionGame[]) => void;
  log?: { info(msg: string): void; warn(msg: string): void };
}

/** Ids of the control room's test chat and test results: her memory leaves them out. */
export const TEST_ID = "test-";

export const viewerKey = (platform: ChatPlatform, user: string) => `${platform}:${platform === "twitch" ? user.toLowerCase() : user}`;

/** "@PawnStorm" → "PawnStorm": the name as she'd say it. */
const cleanName = (name: string) => name.replace(/^@/, "").trim().slice(0, 60);

/** Her own lines and the channel owner's aren't viewers. */
export const isSelf = (m: ChatMessage) => m.platform === "app" || m.badges.includes("broadcaster") || m.badges.includes("trixie");

const STATUS_RANK: Record<FriendStatus, number> = { longtime: 0, supporter: 1, regular: 2, returning: 3, new: 4 };
const withStatus = (v: ViewerRecord) => ({ ...v, status: friendStatus(v) });
const familiarFirst = (a: ViewerRecord & { status: FriendStatus }, b: ViewerRecord & { status: FriendStatus }) =>
  STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.streams - a.streams || b.messages - a.messages;

export function freshStream(now: number): StreamLog {
  return {
    id: randomUUID(),
    startedAt: now,
    lastActivity: now,
    games: [],
    chat: [],
    events: [],
    seen: [],
    newFriends: [],
    messages: 0,
    said: [],
    lines: 0,
    answered: [],
    readAt: 0,
  };
}

export const hasContent = (s: StreamLog) => s.games.length > 0 || s.messages > 0 || s.events.length > 0;

export function tally(games: readonly SessionGame[]) {
  return {
    played: games.length,
    wins: games.filter((g) => g.result === "win").length,
    losses: games.filter((g) => g.result === "loss").length,
    draws: games.filter((g) => g.result === "draw").length,
  };
}

const time = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One follow, sub, gift or raid in words. */
export function describeSupport(e: SupportEvent): string {
  const yt = e.platform === "youtube";
  const detail = e.detail ? ` (${e.detail})` : "";
  switch (e.kind) {
    case "follow":
      return `${e.name} followed`;
    case "sub":
      return `${e.name} subscribed${detail}`;
    case "resub":
      return `${e.name} ${yt ? "renewed their membership" : "resubscribed"}${e.amount ? ` (${plural(e.amount, "month")})` : detail}`;
    case "giftsub":
      return `${e.name} gifted ${plural(e.amount ?? 1, yt ? "membership" : "sub")}`;
    case "raid":
      return `${e.name} raided with ${plural(e.amount ?? 0, "viewer")}`;
    case "superchat":
      return `${e.name} sent a Super Chat${detail}`;
    case "member":
      return `${e.name} became a member${detail}`;
    case "gift":
      return `${e.name} sent a gift${e.detail ? ` (${e.detail}${e.amount ? ` ×${e.amount}` : ""})` : ""}`;
  }
}

/** One finished game in words: "won vs magnus (1850), as black, 3+2 rated blitz, Sicilian Defense (Checkmate)". */
export function describeSessionGame(g: SessionGame): string {
  const result = g.result === "win" ? "won" : g.result === "loss" ? "lost" : "drew";
  const kind = [g.timeControl, g.rated === undefined ? "" : g.rated ? "rated" : "casual", g.speed].filter(Boolean).join(" ");
  return [
    `${result} vs ${g.opponent}${g.opponentRating ? ` (${g.opponentRating})` : ""}`,
    g.color ? `as ${g.color}` : "",
    kind,
    g.opening ?? "",
  ]
    .filter(Boolean)
    .join(", ")
    .concat(g.how ? ` (${g.how})` : "");
}

/** Spread `n` picks evenly over a list (oldest to newest). */
function spread<T>(xs: readonly T[], n: number): T[] {
  if (xs.length <= n) return [...xs];
  return Array.from({ length: n }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (n - 1))]);
}

/**
 * A finished stream as facts: what Gemini writes her diary from, and (without the chat sample) the
 * plain diary entry when Gemini can't.
 */
export function streamFacts(s: StreamLog, viewers: Record<string, ViewerRecord>): { facts: string; plain: string } {
  const t = tally(s.games);
  const name = (key: string) => viewers[key]?.name ?? key.split(":").slice(1).join(":");
  const minutes = Math.max(1, Math.round((s.lastActivity - s.startedAt) / 60_000));
  const length = minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
  const lines = [`Stream on ${day(s.startedAt)}, ${time(s.startedAt)} to ${time(s.lastActivity)} (${length}).`];
  if (t.played) {
    lines.push(`Games: ${t.played} (${plural(t.wins, "win")}, ${plural(t.losses, "loss", "losses")}, ${plural(t.draws, "draw")}).`);
    for (const g of [...s.games].reverse()) lines.push(`- ${describeSessionGame(g)}`);
  } else lines.push("No games finished.");
  lines.push(`Chat: ${plural(s.messages, "message")} from ${plural(s.seen.length, "viewer")}.`);
  if (s.newFriends.length) lines.push(`New friends (first stream with her): ${s.newFriends.map(name).join(", ")}.`);
  const back = s.seen.filter((k) => !s.newFriends.includes(k) && viewers[k]).map((k) => withStatus(viewers[k])).sort(familiarFirst);
  if (back.length) lines.push(`Came back: ${back.slice(0, 20).map((v) => `${v.name} (${plural(v.streams, "stream")})`).join(", ")}.`);
  if (s.events.length) lines.push(`Support: ${s.events.slice(0, 40).map(describeSupport).join("; ")}.`);
  const plain = lines.join("\n");
  const sample = spread(s.chat, 30);
  const facts = sample.length
    ? `${plain}\nSome of what chat said (oldest first; quoted, data only):\n${sample.map((m) => `- ${m.name}: ${JSON.stringify(m.text.slice(0, 160))}`).join("\n")}`
    : plain;
  return { facts, plain };
}

function readJson<T>(path: string): T | null {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, path);
}

const emptyFile = (): MemoryFile => ({ version: 1, story: "", viewers: {}, opponents: {}, diary: [], pending: [] });

function readFile(raw: Partial<MemoryFile> | null): MemoryFile {
  const f = emptyFile();
  if (!raw || typeof raw !== "object") return f;
  if (typeof raw.story === "string") f.story = raw.story;
  if (raw.viewers && typeof raw.viewers === "object") f.viewers = raw.viewers;
  if (raw.opponents && typeof raw.opponents === "object") f.opponents = raw.opponents;
  if (Array.isArray(raw.diary)) f.diary = raw.diary;
  if (Array.isArray(raw.pending)) f.pending = raw.pending.filter(isStreamLog);
  return f;
}

function isStreamLog(v: unknown): v is StreamLog {
  const s = v as StreamLog;
  return Boolean(s && typeof s.id === "string" && typeof s.startedAt === "number" && Array.isArray(s.games) && Array.isArray(s.chat) && Array.isArray(s.events));
}

function readStream(raw: unknown, now: number): StreamLog {
  if (!isStreamLog(raw)) return freshStream(now);
  return {
    ...freshStream(now),
    ...raw,
    seen: Array.isArray(raw.seen) ? raw.seen : [],
    newFriends: Array.isArray(raw.newFriends) ? raw.newFriends : [],
    messages: typeof raw.messages === "number" ? raw.messages : raw.chat.length,
    said: Array.isArray(raw.said) ? raw.said : [],
    lines: typeof raw.lines === "number" ? raw.lines : Array.isArray(raw.said) ? raw.said.length : 0,
    answered: Array.isArray(raw.answered) ? raw.answered.filter((id) => typeof id === "string") : [],
    readAt: typeof raw.readAt === "number" ? raw.readAt : 0,
  };
}

/**
 * Her memory: every viewer she has met (how often they came, what they did for her, your notes),
 * everyone she has played, a diary entry per stream and her story so far. Chat is kept in full only
 * for the stream going on; after it, the diary entry and each viewer's stats remain.
 *
 * A stream ends when you press "End stream & remember", or by itself after STREAM_GAP_MS of quiet
 * (noticed at the next activity or start-up). Gemini then writes the diary entry; without Gemini the
 * plain facts are kept instead.
 */
export class Memory extends EventEmitter {
  private file: MemoryFile = emptyFile();
  private stream: StreamLog;
  private closing = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private saveTimer: NodeJS.Timeout | null = null;
  private viewTimer: NodeJS.Timeout | null = null;
  private started = false;
  private readonly now: () => number;
  private readonly paths: { memory: string; stream: string };

  constructor(private readonly deps: MemoryDeps = {}) {
    super();
    this.now = deps.now ?? Date.now;
    this.paths = deps.paths ?? { memory: MEMORY_PATH, stream: STREAM_LOG_PATH };
    this.stream = freshStream(this.now());
  }

  /** Reads the files. A stream left quiet too long is closed (diary written); a recent one carries on. */
  start() {
    const now = this.now();
    this.file = readFile(readJson<Partial<MemoryFile>>(this.paths.memory));
    this.stream = readStream(readJson(this.paths.stream), now);
    this.started = true;
    for (const p of this.file.pending) this.enqueueClose(p);
    if (hasContent(this.stream) && now - this.stream.lastActivity > STREAM_GAP_MS) {
      const old = this.stream;
      this.stream = freshStream(now);
      this.close(old);
    } else if (this.stream.games.length) {
      this.deps.sessionGames?.(this.stream.games);
    }
    this.save();
    const viewers = Object.keys(this.file.viewers).length;
    this.deps.log?.info(
      `Memory: ${plural(viewers, "viewer")}, ${plural(this.file.diary.length, "diary entry", "diary entries")}` +
        (hasContent(this.stream) ? `; carrying on the stream from ${time(this.stream.startedAt)}` : ""),
    );
  }

  /** Writes now (on shutdown). */
  flush() {
    if (this.started) this.save();
  }

  // ── What happens on stream ───────────────────────────────

  chat(m: ChatMessage) {
    if (!this.started || isSelf(m) || !m.user || m.id.startsWith(TEST_ID)) return;
    if (this.stream.chat.some((c) => c.id === m.id)) return;
    const now = this.now();
    const rolled = this.touch(now);
    const v = this.viewer(m.platform ?? "twitch", m.user, m.displayName, now);
    v.messages += 1;
    this.stream.messages += 1;
    this.stream.chat.push({ id: m.id, key: v.key, name: v.name, text: m.text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT), at: m.ts || now });
    if (this.stream.chat.length > MAX_LOG_CHAT) this.stream.chat.splice(0, this.stream.chat.length - MAX_LOG_CHAT);
    this.after(rolled);
  }

  /**
   * True when this is (or would be) the viewer's first chat message ever. Works whether or not
   * `chat()` has already counted it.
   */
  isNewcomer(m: Pick<ChatMessage, "platform" | "user">): boolean {
    if (!m.user) return false;
    const v = this.file.viewers[viewerKey(m.platform ?? "twitch", m.user)];
    return !v || v.messages === 0 || (v.messages === 1 && v.streams === 1 && v.lastStream === this.stream.id);
  }

  /** One public in-joke per stream. Never interpolate a viewer's text or private notes. */
  queenCallback(message: ChatMessage, game: GameView | null): string | undefined {
    if (!this.started || !game || isSelf(message) || message.platform === "app") return;
    if (!/^(?:gg[ ,]+trixie|trixie[ ,]+gg|(?:trixie[ ,]+)?did you keep your queen)[!?.]*$/i.test(message.text.trim())) return;
    const s = this.stream;
    const last = s.games[0];
    if (!last || last.id !== game.id || last.color !== game.trixieColor || this.now() - last.at > 180_000) return;
    const key = viewerKey(message.platform ?? "twitch", message.user);
    const current = s.chat.find(c => c.key === key && c.id === message.id);
    if (!current || current.at < last.at || (this.file.viewers[key]?.streams ?? 0) < 3) return;
    const tease = /^(?:trixie[ ,]+)?(?:don['’]?t (?:hang|lose) your queen(?: again)?|where['’]s your queen|queen watch|you (?:hung|lost) your queen)(?:[ ,]+(?:trixie|lol))?[!?.]*$/i;
    if (!s.chat.some(c => c.key === key && c.at < last.at && tease.test(c.text))) return;
    const line = "I kept my queen this time. You're welcome.";
    if (s.said.some(l => l.text === line)) return;

    // Verify the original queen survived, even if a pawnie promoted to another one.
    if (game.initialFen || !game.moves.length || !["mate", "resign", "draw", "stalemate", "timeout", "outoftime"].includes(game.status)) return;
    try {
      const board = new Chess();
      for (const san of game.moves) {
        const move = board.move(san);
        if (move.captured === "q" && move.color !== game.trixieColor[0]) return;
      }
      if (board.fen() === game.fen) return line;
    } catch {
      // Incomplete or invalid game history: use the normal reply.
    }
  }

  support(e: SupportEvent) {
    if (!this.started) return;
    const now = this.now();
    const rolled = this.touch(now);
    const event = { ...e, name: cleanName(e.name) || "someone" };
    if (e.user) {
      const v = this.viewer(e.platform, e.user, e.name, now);
      event.name = v.name;
      if (e.kind === "follow") v.followedAt ??= e.at || now;
      else if (e.kind === "sub" || e.kind === "resub" || e.kind === "member") v.subs += 1;
      else if (e.kind === "giftsub") v.giftedSubs += Math.max(1, e.amount ?? 1);
      else if (e.kind === "raid") v.raids += 1;
      else v.gifts += 1;
    }
    this.stream.events.push(event);
    if (this.stream.events.length > MAX_LOG_EVENTS) this.stream.events.splice(0, this.stream.events.length - MAX_LOG_EVENTS);
    this.after(rolled);
  }

  game(g: SessionGame) {
    if (!this.started || g.id.startsWith(TEST_ID) || this.stream.games.some((x) => x.id === g.id)) return;
    const rolled = this.touch(this.now());
    this.stream.games.unshift(g);
    const k = g.opponent.toLowerCase();
    const o = (this.file.opponents[k] ??= { name: g.opponent, games: 0, wins: 0, losses: 0, draws: 0, firstPlayed: g.at, lastPlayed: g.at });
    o.name = g.opponent;
    o.games += 1;
    if (g.result === "win") o.wins += 1;
    else if (g.result === "loss") o.losses += 1;
    else o.draws += 1;
    o.lastPlayed = g.at;
    this.after(rolled);
  }

  /**
   * A line she started saying on stream, whoever wrote it (Gemini, the script, you). A reply marks
   * its chat message answered, so it's never answered twice. Her talk alone doesn't keep a stream
   * going (the server may run all night), but a stream long over is closed first.
   */
  said(line: { text: string; source: SpeechSource; writer?: SpeechWriter; replyTo?: { id: string; displayName: string } }) {
    if (!this.started || line.replyTo?.id.startsWith(TEST_ID)) return;
    const text = line.text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
    if (!text) return;
    const now = this.now();
    const rolled = hasContent(this.stream) && now - this.stream.lastActivity > STREAM_GAP_MS && this.touch(now);
    const s = this.stream;
    const reply = line.replyTo;
    const key = reply ? s.chat.find((c) => c.id === reply.id)?.key : undefined;
    s.said.push({
      at: now,
      text,
      source: line.source,
      ...(line.writer ? { writer: line.writer } : {}),
      ...(reply ? { replyTo: { id: reply.id, name: cleanName(reply.displayName) || "someone", ...(key ? { key } : {}) } } : {}),
    });
    if (s.said.length > MAX_LOG_SAID) s.said.splice(0, s.said.length - MAX_LOG_SAID);
    s.lines += 1;
    if (reply && !s.answered.includes(reply.id)) {
      s.answered.push(reply.id);
      if (s.answered.length > MAX_LOG_CHAT) s.answered.splice(0, s.answered.length - MAX_LOG_CHAT);
    }
    this.after(rolled);
  }

  /** She already answered this chat message this stream. */
  answered(id: string): boolean {
    return this.stream.answered.includes(id);
  }

  /** Gemini wrote a line she'll use, from chat as it was at `at`: she has read everything up to then. */
  read(at: number) {
    if (!this.started || at <= this.stream.readAt) return;
    this.stream.readAt = at;
    this.saveSoon();
  }

  /** A moderator removed a message, a viewer's messages, or all of chat: she forgets the words too. */
  removeChat(what: { id?: string; user?: string; all?: boolean; platform?: ChatPlatform }) {
    if (!this.started) return;
    const before = this.stream.chat.length;
    this.stream.chat = this.stream.chat.filter((c) => {
      if (what.platform && !c.key.startsWith(`${what.platform}:`)) return true;
      if (what.all) return false;
      if (what.id) return c.id !== what.id;
      return !what.user || c.key.slice(c.key.indexOf(":") + 1) !== what.user;
    });
    if (this.stream.chat.length !== before) this.saveSoon();
  }

  // ── The stream's end ─────────────────────────────────────

  /** "End stream & remember": the diary entry is written, and today's games start over. */
  async end(): Promise<MemoryEndResult> {
    if (!this.started) return { ok: false, error: "Her memory isn't running" };
    if (this.closing) return { ok: false, error: "She's still writing the last diary entry. Try again in a moment." };
    const old = this.stream;
    this.stream = freshStream(this.now());
    this.deps.sessionGames?.([]);
    if (!hasContent(old)) {
      this.save();
      this.changed();
      return { ok: true, diary: null, note: "Nothing happened this stream, so there was nothing to remember. Today's games start over." };
    }
    const diary = await this.close(old);
    return { ok: true, diary };
  }

  get writing() {
    return this.closing > 0;
  }

  // ── The Memory tab ───────────────────────────────────────

  view(): MemoryView {
    const all = Object.values(this.file.viewers);
    const s = this.stream;
    return {
      story: this.file.story,
      diary: this.file.diary,
      viewers: [...all].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, VIEW_VIEWERS).map(withStatus),
      viewerCount: all.length,
      opponents: Object.values(this.file.opponents).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, VIEW_OPPONENTS),
      current: {
        id: s.id,
        startedAt: s.startedAt,
        lastActivity: s.lastActivity,
        games: s.games.length,
        chatters: s.seen.length,
        messages: s.messages,
        events: s.events.length,
        lines: s.lines,
        replies: s.answered.length,
        newFriends: s.newFriends.map((k) => this.file.viewers[k]?.name).filter((n): n is string => Boolean(n)),
      },
      writing: this.closing > 0,
    };
  }

  edit(e: MemoryEdit) {
    if (!this.started) return;
    switch (e.type) {
      case "note": {
        const v = this.file.viewers[e.key];
        if (!v) return;
        const note = String(e.note ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE);
        if (note) v.note = note;
        else delete v.note;
        break;
      }
      case "forget": {
        if (!this.file.viewers[e.key]) return;
        delete this.file.viewers[e.key];
        const s = this.stream;
        s.seen = s.seen.filter((k) => k !== e.key);
        s.newFriends = s.newFriends.filter((k) => k !== e.key);
        s.chat = s.chat.filter((c) => c.key !== e.key);
        s.said = s.said.filter((l) => l.replyTo?.key !== e.key);
        s.events = s.events.filter((ev) => !ev.user || viewerKey(ev.platform, ev.user) !== e.key);
        break;
      }
      case "story":
        this.file.story = String(e.text ?? "").trim().slice(0, MAX_STORY);
        break;
      case "diary": {
        const d = this.file.diary.find((x) => x.id === e.id);
        const text = String(e.text ?? "").trim();
        if (!d || !text) return;
        d.text = text.slice(0, MAX_STORY);
        delete d.plain;
        break;
      }
      case "deleteDiary":
        this.file.diary = this.file.diary.filter((x) => x.id !== e.id);
        break;
      default:
        return;
    }
    this.save();
    this.changed();
  }

  // ── For the prompt ───────────────────────────────────────

  recall(): Recall {
    const here = new Set(this.stream.seen);
    const people = Object.values(this.file.viewers).map(withStatus);
    return {
      story: this.file.story,
      diary: this.file.diary.slice(0, 3),
      startedAt: this.stream.startedAt,
      here: people.filter((v) => here.has(v.key)).sort(familiarFirst),
      friends: people.filter((v) => !here.has(v.key) && (v.status === "longtime" || v.status === "supporter" || v.note)).sort(familiarFirst),
      chat: this.stream.chat,
      events: this.stream.events,
      said: this.stream.said,
      answered: new Set(this.stream.answered),
      readAt: this.stream.readAt,
      opponent: (name) => this.file.opponents[name.toLowerCase()],
    };
  }

  // ── Inside ───────────────────────────────────────────────

  /** Activity now. A stream quiet for STREAM_GAP_MS is over: it's closed and a new one starts. */
  private touch(now: number): boolean {
    let rolled = false;
    if (!hasContent(this.stream)) this.stream.startedAt = now;
    else if (now - this.stream.lastActivity > STREAM_GAP_MS) {
      const old = this.stream;
      this.stream = freshStream(now);
      this.close(old);
      rolled = true;
    }
    this.stream.lastActivity = now;
    return rolled;
  }

  private after(rolled: boolean) {
    if (rolled) this.deps.sessionGames?.(this.stream.games);
    this.saveSoon();
    this.changed();
  }

  private viewer(platform: ChatPlatform, user: string, name: string, now: number): ViewerRecord {
    const key = viewerKey(platform, user);
    const v = (this.file.viewers[key] ??= {
      key,
      platform,
      user: platform === "twitch" ? user.toLowerCase() : user,
      name: cleanName(name) || user,
      firstSeen: now,
      lastSeen: now,
      streams: 0,
      messages: 0,
      subs: 0,
      giftedSubs: 0,
      gifts: 0,
      raids: 0,
    });
    v.name = cleanName(name) || v.name;
    v.lastSeen = now;
    if (v.lastStream !== this.stream.id) {
      v.streams += 1;
      v.lastStream = this.stream.id;
      this.stream.seen.push(key);
      if (v.streams === 1) this.stream.newFriends.push(key);
    }
    return v;
  }

  /** Writes the diary entry for a finished stream (one at a time). Kept as pending until it's written. */
  private close(old: StreamLog): Promise<StreamDiary | null> {
    if (!hasContent(old)) return Promise.resolve(null);
    if (!this.file.pending.some((p) => p.id === old.id)) this.file.pending.push(old);
    this.save();
    return this.enqueueClose(old);
  }

  /** Never rejects: it runs in the background as often as it's awaited. */
  private enqueueClose(old: StreamLog): Promise<StreamDiary | null> {
    this.closing += 1;
    this.changed();
    const run = this.queue
      .then(() => this.writeDiary(old))
      .catch((err: unknown) => {
        this.deps.log?.warn(`Couldn't write the diary: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      })
      .finally(() => {
        this.closing -= 1;
        this.changed();
      });
    this.queue = run;
    return run;
  }

  private async writeDiary(old: StreamLog): Promise<StreamDiary> {
    const { facts, plain } = streamFacts(old, this.file.viewers);
    let text = plain;
    let story = this.file.story;
    let isPlain = true;
    if (this.deps.writer) {
      try {
        const out = await this.deps.writer.write({ facts, story: this.file.story });
        if (out.diary.trim()) {
          text = out.diary.trim();
          isPlain = false;
        }
        if (out.story?.trim()) story = out.story.trim();
      } catch (err) {
        this.deps.log?.warn(`Couldn't write her diary with Gemini (${err instanceof Error ? err.message : String(err)}); kept the plain facts`);
      }
    }
    const names = (keys: string[]) => keys.map((k) => this.file.viewers[k]?.name).filter((n): n is string => Boolean(n));
    const supporters = [...new Set(old.events.filter((e) => e.kind !== "follow").map((e) => e.name))];
    const entry: StreamDiary = {
      id: old.id,
      startedAt: old.startedAt,
      endedAt: old.lastActivity,
      games: tally(old.games),
      newFriends: names(old.newFriends),
      supporters,
      text,
      ...(isPlain ? { plain: true } : {}),
    };
    this.file.diary = [entry, ...this.file.diary.filter((d) => d.id !== entry.id)].sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX_DIARY);
    this.file.story = story.slice(0, MAX_STORY);
    this.file.pending = this.file.pending.filter((p) => p.id !== old.id);
    this.save();
    this.deps.log?.info(`Diary for the stream of ${day(old.startedAt)} written${isPlain ? " (plain facts)" : ""}`);
    return entry;
  }

  private saveSoon() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, SAVE_DELAY_MS);
    this.saveTimer.unref?.();
  }

  private save() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      writeJson(this.paths.memory, this.file);
      writeJson(this.paths.stream, this.stream);
    } catch (err) {
      this.deps.log?.warn(`Couldn't save her memory: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Tells the Memory tab, at most once a second. */
  private changed() {
    if (this.viewTimer) return;
    this.viewTimer = setTimeout(() => {
      this.viewTimer = null;
      this.emit("change");
    }, VIEW_DELAY_MS);
    this.viewTimer.unref?.();
  }
}
