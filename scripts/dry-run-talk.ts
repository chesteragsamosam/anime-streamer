/**
 * Dry run: a made-up stream (chat, a resub, a raid, one game) played through her real Gemini code
 * paths with both talk switches on "Gemini": her own talk (BrainTalk) and chat replies (Brain), each
 * with everything she knows (knowledge.ts) and a seeded memory of past streams.
 *
 * Nothing reaches the stream: no speech queue, no ElevenLabs, no overlay, and her real memory in
 * data/ is never touched (a temporary copy is used, then deleted). It does call Gemini for real
 * (about 15–20 calls), so it uses your GEMINI_API_KEY.
 *
 *   npm run dryrun:talk            (add -- --seed 7 for different dice rolls, -- --pace 0 to skip the waits)
 *
 * Run it yourself at a terminal; anywhere else (Claude Code testing, a pipe) it needs --spend, and it
 * stops at --max-calls (default 40) Gemini calls whatever happens (server/spend-guard.ts).
 *
 * Lines count as said the moment they're written (as with auto-approve on), so her memory of the
 * stream (what she said, which messages she answered or hasn't read) builds up as it would live.
 * Two Gemini failures are simulated, to show the hard-coded lines taking over.
 *
 * The transcript is printed and saved to tmp/dry-run-talk-<time>.md.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { config } from "../server/config";
import { allowScript } from "../server/spend-guard";
import { Gemini, GeminiError, type GeminiResult, type GeminiTask } from "../server/brain/gemini";
import { Brain } from "../server/brain/brain";
import { BrainTalk, loadTalkSystem, type OwnSource } from "../server/brain/talk";
import { loadPersona } from "../server/brain/persona";
import { knowledgeBlock, newsSinceLastLine } from "../server/brain/knowledge";
import { classify, wantsReply } from "../server/brain/chat-filter";
import { Memory } from "../server/memory";
import { toAlert } from "../server/twitch/events";
import { openingFor } from "../server/lichess/openings";
import { ScriptedChat } from "../server/chat-replies";
import { DIALOGUE, dialogueFace, dialogueScript, type DialogueLine } from "../shared/dialogue";
import { stripTags } from "../shared/voice";
import { defaultBrainSettings, mergeBrainSettings } from "../shared/brain";
import { KNOWLEDGE_KEYS, friendStatus, FRIEND_LABEL, type ViewerRecord } from "../shared/memory";
import type { BrainSettings, ChatMessage, Emotion, GameView, SessionGame, StreamState } from "../shared/types";

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(name);
  const v = i > 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(v) ? v : fallback;
};
const SEED = arg("--seed", 1);
/** Real seconds between Gemini calls: a live stream spreads them out, so the run shouldn't burst (429s). */
const PACE_MS = arg("--pace", 4) * 1000;
/** The most Gemini calls this run may make (a run takes about 16; server/spend-guard.ts). */
const MAX_CALLS = arg("--max-calls", 40);

if (!config.GEMINI_API_KEY) {
  console.error("GEMINI_API_KEY isn't set in .env: the dry run needs Gemini.");
  process.exit(1);
}
// Before anything is made (the temporary memory): no permission, no run.
allowScript("The dry run", { gemini: MAX_CALLS });

// ── Dice and clock ───────────────────────────────────────────────

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const dice = mulberry32(SEED);
let lastRoll: number | null = null;
const roll = () => (lastRoll = dice());

const START = Date.now();
let clock = START;
const DAY = 86_400_000;

// ── Her settings: yours, with both talk switches on Gemini ──────

function savedSettings(): { brain: BrainSettings; gameTalk: Record<string, number> | undefined } {
  try {
    const raw = JSON.parse(readFileSync(resolve(process.cwd(), "data/stream-settings.json"), "utf8"));
    return { brain: mergeBrainSettings(defaultBrainSettings(), raw.brain), gameTalk: raw.gameTalk };
  } catch {
    return { brain: defaultBrainSettings(), gameTalk: undefined };
  }
}
const saved = savedSettings();
const settings: BrainSettings = { ...saved.brain, ownTalk: "brain", chatReplies: "brain" };

// ── A memory of past streams (temporary files) ───────────────────

const dir = mkdtempSync(join(tmpdir(), "trixie-dryrun-"));
const viewer = (key: string, name: string, streams: number, messages: number, extra: Partial<ViewerRecord> = {}): ViewerRecord => {
  const [platform, user] = key.split(":") as ["twitch" | "youtube", string];
  return { key, platform, user, name, firstSeen: START - streams * 4 * DAY, lastSeen: START - 2 * DAY, streams, lastStream: "old", messages, subs: 0, giftedSubs: 0, gifts: 0, raids: 0, ...extra };
};
const pastViewers = [
  viewer("twitch:knightowl", "KnightOwl", 14, 412, { subs: 3, followedAt: START - 50 * DAY, note: "Her first-ever subscriber. Always asks about the London System." }),
  viewer("youtube:UC_pawnstorm", "PawnStorm", 6, 88, { gifts: 2 }),
  viewer("twitch:bishop_pair", "bishop_pair", 3, 41),
  viewer("twitch:g_rook", "G_Rook", 2, 9),
  viewer("twitch:oldpal", "OldPal", 11, 230, { lastSeen: START - 9 * DAY }),
];
writeFileSync(
  join(dir, "memory.json"),
  JSON.stringify({
    version: 1,
    story:
      "I started streaming in late October with big dreams and a habit of sacrificing everything. KnightOwl was my very first subscriber and has been here almost every stream since. PawnStorm sends Super Chats whenever I hang my queen. I finally beat magnus_fan last week after losing to him twice.",
    viewers: Object.fromEntries(pastViewers.map((v) => [v.key, v])),
    opponents: { magnus_fan: { name: "magnus_fan", games: 5, wins: 3, losses: 1, draws: 1, firstPlayed: START - 20 * DAY, lastPlayed: START - 2 * DAY } },
    diary: [
      {
        id: "d2",
        startedAt: START - 2 * DAY,
        endedAt: START - 2 * DAY + 2.5 * 3_600_000,
        games: { played: 6, wins: 4, losses: 1, draws: 1 },
        newFriends: ["G_Rook"],
        supporters: ["PawnStorm"],
        text: "Six games and four wins! PawnStorm sent a Super Chat right after I blundered my rook, which was rude and also very sweet. G_Rook showed up for the first time and asked about the Najdorf. Beat magnus_fan at last.",
      },
      {
        id: "d1",
        startedAt: START - 5 * DAY,
        endedAt: START - 5 * DAY + 3_600_000,
        games: { played: 2, wins: 0, losses: 2, draws: 0 },
        newFriends: [],
        supporters: [],
        text: "Short stream, two losses. KnightOwl kept everyone laughing anyway.",
      },
    ],
    pending: [],
  }),
);
const memory = new Memory({ paths: { memory: join(dir, "memory.json"), stream: join(dir, "stream.json") }, now: () => clock });
memory.start();

// ── The stream (a StreamState with just what her prompts read) ───

const state = {
  game: null as GameView | null,
  chat: [] as ChatMessage[],
  session: [] as SessionGame[],
  record: { wins: 0, losses: 0, draws: 0 },
  bot: {
    mode: "auto",
    lobby: { kind: "waiting" },
    account: "Trixie_Tal",
    ratings: { bullet: { rating: 1712, games: 64 }, blitz: { rating: 1846, games: 231 }, rapid: { rating: 1903, games: 38 } },
    settings: { challenge: { speeds: ["blitz", "rapid"], rated: true, casual: true } },
  },
  viewerQueue: { entries: [] as unknown[], settings: { open: true, limitSec: 180, incrementSec: 2, rated: false } },
  brain: { settings, model: config.GEMINI_MODEL, calls: 0, tokensIn: 0, tokensOut: 0, dropped: 0, thinking: false },
  gameTalk: saved.gameTalk,
  speaking: null,
  queue: [],
} as unknown as StreamState;

// ── Gemini, with each call measured ──────────────────────────────

interface Call {
  ms: number;
  tokensIn: number;
  tokensOut: number;
}
const calls: Call[] = [];
const realGemini = new Gemini(config.GEMINI_API_KEY, config.GEMINI_MODEL);
let lastSystem = "";
let lastCallAt = 0;
/** The next Gemini call fails, as if Gemini were down. */
let failNext = false;
const gemini = {
  model: realGemini.model,
  async line(system: string, prompt: string, task?: GeminiTask): Promise<GeminiResult> {
    if (failNext) {
      failNext = false;
      throw new GeminiError(503, "503: Gemini is down (simulated)");
    }
    const wait = lastCallAt + PACE_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCallAt = Date.now();
    const t0 = Date.now();
    lastSystem = system;
    const r = await realGemini.line(system, prompt, task);
    calls.push({ ms: Date.now() - t0, ...r.usage });
    return r;
  },
};

// ── The transcript ───────────────────────────────────────────────

const out: string[] = [];
const stamp = () => new Date(clock).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const print = (line: string) => {
  out.push(line);
  console.log(line);
};
const lastCall = () => {
  const c = calls.at(-1);
  return c ? ` _(${c.tokensIn.toLocaleString()} in / ${c.tokensOut} out · ${(c.ms / 1000).toFixed(1)} s)_` : "";
};
const notes: string[] = [];
const said: { kind: "talk" | "reply"; text: string; emotion: Emotion; to?: string; scripted?: boolean }[] = [];
const scriptedChat = new ScriptedChat();
const stats = { talkAsked: 0, talkSaid: 0, talkRefused: 0, talkDropped: 0, chat: 0, replied: 0, dropped: 0, fallbacks: 0, twice: 0, skipped: {} as Record<string, number> };

let thinking = false;
const patch = (p: Partial<StreamState["brain"]>) => {
  Object.assign(state.brain, p);
  if (p.thinking !== undefined) thinking = p.thinking;
};
const service = (s: { state: string; detail?: string }) => {
  if (s.state === "error") notes.push(`Gemini error: ${s.detail}`);
};
const log = { info: (m: string) => notes.push(m), warn: (m: string) => notes.push(`WARN ${m}`) };
const knowledge = () => knowledgeBlock(KNOWLEDGE_KEYS, state, memory.recall(), clock);

const talk = new BrainTalk({
  gemini,
  system: loadTalkSystem(),
  state: () => state,
  busy: () => false,
  say: (line) => {
    said.push({ kind: "talk", text: line.text, emotion: line.emotion });
    memory.said({ text: stripTags(line.text), source: "brain", writer: "brain" });
  },
  patch,
  service,
  log,
  now: () => clock,
  knowledge,
  news: () => newsSinceLastLine(memory.recall(), clock),
  fallback: (line, source) => {
    const text = dialogueScript(line);
    said.push({ kind: "talk", text, emotion: dialogueFace(line), scripted: true });
    memory.said({ text: stripTags(text), source, writer: "scripted" });
  },
  read: (at) => memory.read(at),
});

const brain = new Brain({
  gemini,
  system: loadPersona(),
  state: () => state,
  names: () => ["trixie", "trixie_tal"],
  chatBusy: () => false,
  say: (line) => {
    said.push({ kind: "reply", text: line.text, emotion: line.emotion, to: line.replyTo.displayName });
    memory.said({ text: stripTags(line.text), source: "chat", writer: "brain", replyTo: line.replyTo });
  },
  scripted: (m, kind) => {
    const r = scriptedChat.reply(m, kind, state, clock);
    said.push({ kind: "reply", text: r.text, emotion: r.emotion, to: m.displayName, scripted: true });
    memory.said({ text: stripTags(r.text), source: "chat", writer: "scripted", replyTo: { id: m.id, displayName: m.displayName } });
  },
  patch,
  service,
  log,
  now: () => clock,
  rnd: roll,
  knowledge,
  answered: (id) => memory.answered(id),
  read: (at) => memory.read(at),
});

const settle = async () => {
  while (talk.writing || thinking) await new Promise((r) => setTimeout(r, 50));
};

// ── What can happen ──────────────────────────────────────────────

const lineFrom = (group: string): DialogueLine => {
  const pool = DIALOGUE.filter((l) => l.group === group);
  if (!pool.length) throw new Error(`No script lines in group ${group}`);
  return pool[Math.floor(dice() * pool.length)];
};

let seq = 0;
const who = (key: string) => {
  const v = memory.view().viewers.find((x) => x.key === key);
  return v ? FRIEND_LABEL[friendStatus(v)] : "first message ever";
};

async function ownTalk(group: string, source: OwnSource, why: string, opts: { fail?: boolean } = {}) {
  stats.talkAsked += 1;
  failNext = Boolean(opts.fail);
  const line = lineFrom(group);
  const before = said.length;
  const n = notes.length;
  if (!talk.write(line, source)) {
    failNext = false;
    stats.talkRefused += 1;
    print(`**${stamp()}** · _her own talk (${why}): not now, ${settings.ownTalkGapSec} s gap since her last line_`);
    return;
  }
  await settle();
  const line2 = said.slice(before).find((s) => s.kind === "talk");
  if (line2?.scripted) {
    stats.talkSaid += 1;
    stats.fallbacks += 1;
    print(`**${stamp()}** 🔵 **Trixie** · own talk · ${why} · script line, because Gemini failed (${notes.slice(n).find((x) => x.startsWith("WARN"))?.slice(5) ?? "?"})\n> ${line2.text}`);
  } else if (line2) {
    stats.talkSaid += 1;
    print(`**${stamp()}** 🟡 **Trixie** · own talk · ${why} · \`${line2.emotion}\`${lastCall()}\n> ${line2.text}`);
  } else {
    stats.talkDropped += 1;
    print(`**${stamp()}** · _her own talk (${why}): nothing usable (${notes.slice(n).join("; ") || "no reason given"})_`);
  }
}

const sent: ChatMessage[] = [];

/** The same message handed over a second time (as a chat service may after a reconnect). */
async function again(index: number) {
  const m = sent[index];
  print(`**${stamp()}** 💬 _the chat service hands over ${m.displayName}'s "${m.text}" again_`);
  const before = said.length;
  brain.onChat(m);
  await settle();
  const twice = said.length > before;
  if (twice) stats.twice += 1;
  print(twice ? `   ↳ ⚠️ _answered a second time_` : `   ↳ _no reply: she already answered it_`);
}

async function chat(key: string, name: string, text: string, opts: { fail?: boolean } = {}) {
  const [platform, user] = key.split(":") as ["twitch" | "youtube", string];
  const status = who(key);
  const m: ChatMessage = { id: `dry-${++seq}`, user, displayName: name, text, badges: [], platform, ts: clock };
  sent.push(m);
  state.chat = [...state.chat, m].slice(-60);
  memory.chat(m);
  stats.chat += 1;
  failNext = Boolean(opts.fail);
  print(`**${stamp()}** 💬 **${name}** _(${platform}, ${status})_: ${text}`);

  lastRoll = null;
  const before = said.length;
  const n = notes.length;
  brain.onChat(m);
  const asked = thinking;
  await settle();
  failNext = false; // only meant for this message's reply
  const reply = said.slice(before).find((s) => s.kind === "reply");
  if (reply?.scripted) {
    stats.replied += 1;
    stats.fallbacks += 1;
    print(`   ↳ 🔵 **Trixie** replies · hard-coded, because Gemini failed (${notes.slice(n).find((x) => x.startsWith("WARN"))?.slice(5) ?? "?"})\n> ${reply.text}`);
    return;
  }
  if (reply) {
    stats.replied += 1;
    print(`   ↳ 🟡 **Trixie** replies · \`${reply.emotion}\`${lastCall()}\n> ${reply.text}`);
    return;
  }
  let why: string;
  if (asked) {
    stats.dropped += 1;
    why = `Gemini answered but it was dropped: ${notes.slice(n).join("; ")}`;
  } else {
    const c = classify(text, user, ["trixie", "trixie_tal"]);
    why =
      ("skip" in c ? `filtered (${c.skip})` : null) ??
      (() => {
        const w = wantsReply(c, settings, () => lastRoll ?? 1);
        if (w === "not picked") return `not picked (rolled ${Math.round((lastRoll ?? 1) * 100)} vs ${settings.chancePct}% chance)`;
        return w;
      })() ??
      `cooldown (${settings.replyGapSec} s between replies, ${settings.userGapSec} s per viewer)`;
  }
  const bucket = why.split(" (")[0];
  stats.skipped[bucket] = (stats.skipped[bucket] ?? 0) + 1;
  print(`   ↳ _no reply: ${why}_`);
}

function alert(type: string, ev: Record<string, unknown>) {
  const a = toAlert(type, ev, () => 0.5)!;
  if (a.support) memory.support({ ...a.support, at: clock });
  memory.said({ text: stripTags(a.line), source: "alert", writer: "scripted" });
  print(`**${stamp()}** 🔵 **Alert** · ${a.title} · hard-coded thank-you:\n> ${a.line}`);
}

function event(text: string) {
  print(`**${stamp()}** ── _${text}_`);
}

const at = (sec: number) => {
  clock = START + sec * 1000;
};

// A blitz game vs magnus_fan, Trixie black. Her evaluations are from White's side.
const MOVES = ["d4", "Nf6", "c4", "e6", "Nc3", "Bb4", "e3", "O-O", "Bd3", "d5", "Nf3", "c5", "O-O", "Nc6", "a3", "Bxc3", "bxc3", "dxc4", "Bxc4", "Qc7"];
function game(ply: number, evals: number[], extra: Partial<GameView> = {}): GameView {
  const moves = MOVES.slice(0, ply);
  return {
    id: "dryrun",
    fen: "",
    trixieColor: "black",
    white: { name: "magnus_fan", rating: 1792, clockMs: 150_000 },
    black: { name: "Trixie_Tal", title: "BOT", rating: 1846, clockMs: 162_000 },
    turn: ply % 2 === 0 ? "white" : "black",
    moves,
    status: "started",
    speed: "blitz",
    timeControl: "3+2",
    clockLimit: { initialMs: 180_000, incrementMs: 2_000 },
    clockRunning: false,
    rated: true,
    opening: openingFor(moves),
    evalHistory: evals.map((cp, i) => ({ ply: i * 2, cp })),
    clockAt: clock,
    ...extra,
  } as GameView;
}

// ── The run ──────────────────────────────────────────────────────

async function main() {
  print(`# Dry run: Trixie with automatic Gemini talk\n`);
  print(
    `Model \`${config.GEMINI_MODEL}\` · seed ${SEED} · your saved settings with **her own talk and chat replies on Gemini**: ${settings.ownTalkGapSec} s between her own lines, ` +
      `chat replies ${settings.mentionsOnly ? "to mentions only" : `to mentions and questions, plus ${settings.chancePct}% of other messages`}, ` +
      `${settings.replyGapSec} s between replies, ${settings.userGapSec} s per viewer. Everything she knows is in every prompt. Nothing is said on stream.\n`,
  );
  print(`Her memory going in: KnightOwl (long-time supporter, first-ever sub), PawnStorm (Super Chats), bishop_pair (regular), G_Rook (2nd stream), OldPal (long-time, not here today); 2 diary entries; magnus_fan 5 games (3W 1L 1D).\n`);
  print(`🟡 Gemini · 🔵 hard-coded. Every line counts as said straight away, as with auto-approve on.\n\n---\n`);

  at(0);
  event("Stream opens: between games, waiting for challengers");
  await ownTalk("lobby_waiting", "idle", "breaking the silence while waiting");

  at(25);
  await chat("youtube:UC_newhere", "NewHere", "hi trixie!! first time here, found you on the chess subreddit");
  at(50);
  await chat("twitch:knightowl", "KnightOwl", "evening trixie, ready to sac some pieces tonight?");
  at(80);
  await ownTalk("audience", "idle", "breaking the silence");
  at(100);
  alert("channel.subscription.message", { user_login: "knightowl", user_name: "KnightOwl", cumulative_months: 15, tier: "1000" });
  at(130);
  await chat("twitch:bishop_pair", "bishop_pair", "how many games have you played today?");
  at(160);
  alert("channel.raid", { from_broadcaster_user_login: "bigstreamer", from_broadcaster_user_name: "BigStreamer", viewers: 40 });
  at(168);
  await ownTalk("audience", "idle", "breaking the silence after the raid");
  at(175);
  await chat("twitch:raider_joe", "raider_joe", "what is this stream?");
  at(185);
  await chat("twitch:raider_amy", "raider_amy", "hello from the raid");
  at(190);
  await again(sent.length - 2);
  at(200);
  state.bot.lobby = { kind: "liningUp", opponent: "magnus_fan" } as StreamState["bot"]["lobby"];
  event("magnus_fan challenged her: blitz 3+2, rated");
  await ownTalk("lobby_challenge_coming", "idle", "someone wants to play");

  at(240);
  state.bot.lobby = { kind: "waiting" } as StreamState["bot"]["lobby"];
  state.game = game(2, [20]);
  event("Game on: magnus_fan (1792) vs Trixie, she has black");
  await ownTalk("feel_starting", "game", "the game just started");
  at(275);
  state.game = game(9, [20, 25, 30, 20, 35]);
  await chat("youtube:UC_pawnstorm", "PawnStorm", "trixie are you winning??");
  at(300);
  state.game = game(16, [20, 25, 30, 20, 35, 40, 30, -380]);
  event("Opponent blunder: White's position collapses (engine now -3.8 for White)");
  await ownTalk("opponent_blunder", "game", "the opponent blundered");
  at(320);
  await chat("twitch:g_rook", "G_Rook", "LOL he just hung everything");
  at(340);
  await chat("twitch:bishop_pair", "bishop_pair", "trixie what opening is this?", { fail: true });
  at(350);
  state.game = game(20, [20, 25, 30, 20, 35, 40, 30, -380, -520, -760]);
  await ownTalk("feel_over_the_moon", "game", "she's winning big", { fail: true });

  at(395);
  state.game = game(20, [20, 25, 30, 20, 35, 40, 30, -380, -520, -760], { status: "mate", winner: "black" });
  const g: SessionGame = {
    id: "dryrun",
    opponent: "magnus_fan",
    opponentRating: 1792,
    result: "win",
    how: "Checkmate",
    timeControl: "3+2",
    speed: "blitz",
    rated: true,
    color: "black",
    opening: state.game.opening?.name,
    at: clock,
  };
  state.session = [g, ...state.session];
  state.record = { wins: 1, losses: 0, draws: 0 };
  memory.game(g);
  event("Checkmate: Trixie wins");
  await ownTalk("end_win_mate", "game", "after the game");

  at(430);
  state.game = null;
  await chat("twitch:knightowl", "KnightOwl", "GG!! what's your blitz rating now trixie?");
  at(445);
  await chat("twitch:g_rook", "G_Rook", "that bishop retreat was so clean");
  at(460);
  await ownTalk("lobby_after_win", "idle", "breaking the silence after a win");
  at(480);
  await chat("twitch:troll99", "troll99", "trixie you are trash and stupid");
  at(500);
  await chat("youtube:UC_newhere", "NewHere", "trixie do you remember what I said when I came in?");
  at(530);
  await chat("twitch:oldpal", "OldPal", "sorry I'm late! did I miss anything?");
  at(560);
  await ownTalk("lobby_waiting", "idle", "waiting for the next challenger");

  // ── Summary ────────────────────────────────────────────────────
  const tokensIn = calls.reduce((s, c) => s + c.tokensIn, 0);
  const tokensOut = calls.reduce((s, c) => s + c.tokensOut, 0);
  const avgIn = calls.length ? Math.round(tokensIn / calls.length) : 0;
  const avgMs = calls.length ? calls.reduce((s, c) => s + c.ms, 0) / calls.length : 0;
  const slowest = calls.length ? Math.max(...calls.map((c) => c.ms)) : 0;
  print(`\n---\n\n## Numbers\n`);
  print(`- Her own talk: asked ${stats.talkAsked}×, said ${stats.talkSaid}, held back by the gap ${stats.talkRefused}, unusable ${stats.talkDropped}`);
  print(`- Chat: ${stats.chat} messages, answered ${stats.replied}, dropped after Gemini ${stats.dropped}, not answered ${Object.entries(stats.skipped).map(([k, v]) => `${v} ${k}`).join(", ") || "0"}`);
  print(`- Hard-coded lines when Gemini failed: ${stats.fallbacks} · messages answered twice: ${stats.twice}`);
  const mem = memory.view().current;
  print(`- Her memory of the stream: ${mem.lines} lines said (alerts included), ${mem.replies} chat messages answered`);
  print(`- Gemini: ${calls.length} calls, ${tokensIn.toLocaleString()} tokens in (about ${avgIn.toLocaleString()} a call), ${tokensOut.toLocaleString()} out; ${(avgMs / 1000).toFixed(1)} s a call on average, slowest ${(slowest / 1000).toFixed(1)} s`);
  print(`- What one call carries: system prompt with everything she knows, ${lastSystem.length.toLocaleString()} characters at the end of the run`);
  if (notes.some((n) => n.startsWith("WARN") || n.startsWith("Gemini error"))) print(`- Problems: ${notes.filter((n) => n.startsWith("WARN") || n.startsWith("Gemini error")).join("; ")}`);

  const k = lastSystem.indexOf("## What you know right now");
  print(`\n<details><summary>What she knew at the end (the knowledge part of the last prompt)</summary>\n\n\`\`\`\n${k >= 0 ? lastSystem.slice(k) : "(none)"}\n\`\`\`\n</details>\n`);

  mkdirSync(resolve(process.cwd(), "tmp"), { recursive: true });
  const file = resolve(process.cwd(), `tmp/dry-run-talk-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.md`);
  writeFileSync(file, out.join("\n"));
  console.log(`\nSaved: ${file}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => rmSync(dir, { recursive: true, force: true }));
