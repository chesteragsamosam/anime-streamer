import { Chess } from "chess.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatMessage, SessionGame } from "../shared/types";
import { describeViewer, friendStatus, type SupportEvent } from "../shared/memory";
import { Memory, STREAM_GAP_MS, describeSupport, streamFacts, type DiaryWriter, type MemoryDeps } from "./memory";

const HOUR = 60 * 60_000;

function setup(over: Partial<MemoryDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "trixie-memory-"));
  const paths = { memory: join(dir, "memory.json"), stream: join(dir, "stream.json") };
  let now = Date.UTC(2026, 11, 9, 19, 0);
  const sessions: SessionGame[][] = [];
  const warnings: string[] = [];
  const deps = (): MemoryDeps => ({
    paths,
    now: () => now,
    sessionGames: (g) => sessions.push(g),
    log: { info: () => {}, warn: (m) => warnings.push(m) },
    ...over,
  });
  const m = new Memory(deps());
  m.start();
  return {
    m,
    paths,
    now: () => now,
    sessions,
    warnings,
    advance: (ms: number) => (now += ms),
    /** A restart: the files are written, then read by a new Memory. */
    reopen: () => {
      m.flush();
      const again = new Memory(deps());
      again.start();
      return again;
    },
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const settle = async (m: Memory) => {
  while (m.writing) await new Promise((r) => setTimeout(r, 5));
};

let seq = 0;
const chat = (user: string, text = "hi", extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${++seq}`,
  user,
  displayName: user,
  text,
  badges: [],
  platform: "twitch",
  ts: 0,
  ...extra,
});

const game = (id: string, opponent: string, result: SessionGame["result"], extra: Partial<SessionGame> = {}): SessionGame => ({
  id,
  opponent,
  result,
  how: "Checkmate",
  at: 0,
  ...extra,
});

const support = (e: Partial<SupportEvent> & Pick<SupportEvent, "kind" | "name">): SupportEvent => ({ platform: "twitch", at: 0, ...e });

test("a viewer counts once per stream; her own lines, the channel owner and repeats don't count", () => {
  const { m, done } = setup();
  const first = chat("knightowl", "hello!");
  m.chat(first);
  m.chat(first);
  m.chat(chat("KnightOwl", "again"));
  m.chat(chat("trixie", "hi chat", { platform: "app", badges: ["trixie"] }));
  m.chat(chat("owner", "testing", { badges: ["broadcaster"] }));
  const v = m.view();
  assert.equal(v.viewerCount, 1);
  assert.equal(v.viewers[0].messages, 2);
  assert.equal(v.viewers[0].streams, 1);
  assert.equal(v.viewers[0].status, "new");
  assert.deepEqual(v.current.newFriends, ["KnightOwl"]);
  assert.equal(v.current.messages, 2);
  done();
});

test("the control room's test chat and test results stay out of her memory", () => {
  const { m, done } = setup();
  m.chat(chat("knightowl", "fake", { id: "test-123" }));
  m.game(game("test-456", "G_Rook", "win"));
  assert.equal(m.view().viewerCount, 0);
  assert.equal(m.view().current.games, 0);
  assert.equal(m.recall().opponent("G_Rook"), undefined);
  done();
});

test("support counts for the viewer; an anonymous gift is logged but belongs to no one", () => {
  const { m, done } = setup();
  m.support(support({ kind: "follow", user: "pawn", name: "Pawn" }));
  m.support(support({ kind: "sub", user: "pawn", name: "Pawn", detail: "Tier 1" }));
  m.support(support({ kind: "giftsub", user: "pawn", name: "Pawn", amount: 5 }));
  m.support(support({ kind: "raid", user: "bigstreamer", name: "BigStreamer", amount: 40 }));
  m.support(support({ kind: "superchat", platform: "youtube", user: "UCabc", name: "@Yt", detail: "$5.00" }));
  m.support(support({ kind: "giftsub", name: "Someone", amount: 3 }));
  const v = m.view();
  const pawn = v.viewers.find((x) => x.key === "twitch:pawn")!;
  assert.equal(pawn.subs, 1);
  assert.equal(pawn.giftedSubs, 5);
  assert.ok(pawn.followedAt);
  assert.equal(pawn.status, "supporter");
  assert.equal(v.viewers.find((x) => x.key === "youtube:UCabc")!.name, "Yt");
  assert.equal(v.viewerCount, 3);
  assert.equal(v.current.events, 6);
  done();
});

test("finished games build her record against each opponent", () => {
  const { m, done } = setup();
  m.game(game("g1", "Magnus", "win"));
  m.game(game("g1", "Magnus", "win"));
  m.game(game("g2", "magnus", "loss"));
  m.game(game("g3", "Hikaru", "draw"));
  const magnus = m.recall().opponent("MAGNUS")!;
  assert.deepEqual([magnus.games, magnus.wins, magnus.losses, magnus.draws], [2, 1, 1, 0]);
  assert.equal(m.view().current.games, 3);
  done();
});

test("a restart carries on the stream: today's games come back", () => {
  const { m, reopen, sessions, done } = setup();
  m.game(game("g1", "Magnus", "win"));
  m.chat(chat("knightowl"));
  const again = reopen();
  assert.deepEqual(sessions.at(-1)?.map((g) => g.id), ["g1"]);
  assert.equal(again.view().current.messages, 1);
  // The same viewer in the same stream is still one stream.
  again.chat(chat("knightowl"));
  assert.equal(again.view().viewers[0].streams, 1);
  done();
});

test("after a long quiet the next chat starts a new stream: the old one gets a diary, friends come back", async () => {
  const { m, advance, sessions, done } = setup();
  m.chat(chat("knightowl"));
  m.game(game("g1", "Magnus", "win"));
  advance(STREAM_GAP_MS + HOUR);
  m.chat(chat("knightowl", "back again"));
  assert.deepEqual(sessions.at(-1), []);
  await settle(m);
  const v = m.view();
  assert.equal(v.diary.length, 1);
  assert.equal(v.diary[0].plain, true);
  assert.match(v.diary[0].text, /Games: 1 \(1 win/);
  assert.equal(v.viewers[0].streams, 2);
  assert.equal(v.viewers[0].status, "returning");
  assert.deepEqual(v.current.newFriends, []);
  done();
});

test("start-up closes a stream left quiet too long", async () => {
  const { m, reopen, advance, done } = setup();
  m.chat(chat("knightowl"));
  advance(STREAM_GAP_MS + HOUR);
  const again = reopen();
  await settle(again);
  assert.equal(again.view().diary.length, 1);
  assert.equal(again.view().current.messages, 0);
  done();
});

test("ending the stream: Gemini writes the diary and her story; today's games start over", async () => {
  const seen: { facts: string; story: string }[] = [];
  const writer: DiaryWriter = {
    write: async (input) => {
      seen.push(input);
      return { diary: "Great stream with KnightOwl!", story: "I started streaming and made a friend." };
    },
  };
  const { m, sessions, done } = setup({ writer });
  m.chat(chat("knightowl", "gg"));
  m.support(support({ kind: "sub", user: "knightowl", name: "KnightOwl" }));
  m.game(game("g1", "Magnus", "win", { color: "black", opening: "Sicilian Defense" }));
  const res = await m.end();
  assert.ok(res.ok && res.diary);
  assert.equal(res.diary.text, "Great stream with KnightOwl!");
  assert.deepEqual(res.diary.newFriends, ["KnightOwl"]);
  assert.deepEqual(res.diary.supporters, ["KnightOwl"]);
  assert.deepEqual(res.diary.games, { played: 1, wins: 1, losses: 0, draws: 0 });
  assert.equal(res.diary.plain, undefined);
  assert.equal(m.view().story, "I started streaming and made a friend.");
  assert.match(seen[0].facts, /won vs Magnus, as black, Sicilian Defense \(Checkmate\)/);
  assert.match(seen[0].facts, /knightowl: "gg"/);
  assert.deepEqual(sessions.at(-1), []);
  assert.equal(m.view().current.games, 0);
  done();
});

test("ending the stream: Gemini failing keeps the plain facts; an empty stream writes nothing", async () => {
  const writer: DiaryWriter = { write: async () => Promise.reject(new Error("429")) };
  const { m, warnings, done } = setup({ writer });
  const empty = await m.end();
  assert.ok(empty.ok && empty.diary === null && empty.note);
  m.chat(chat("knightowl"));
  const res = await m.end();
  assert.ok(res.ok && res.diary);
  assert.equal(res.diary.plain, true);
  assert.match(res.diary.text, /New friends \(first stream with her\): knightowl/);
  assert.match(warnings.join(), /429/);
  done();
});

test("a stream whose diary wasn't written yet survives a crash", async () => {
  const releases: (() => void)[] = [];
  const writer: DiaryWriter = {
    write: () => new Promise((resolve) => releases.push(() => resolve({ diary: "Remembered!" }))),
  };
  const { m, paths, reopen, done } = setup({ writer });
  m.chat(chat("knightowl"));
  const ending = m.end();
  // Gemini hasn't answered yet: the finished stream is already safe on disk.
  assert.equal(JSON.parse(readFileSync(paths.memory, "utf8")).pending.length, 1);
  const again = reopen();
  while (releases.length < 2) await new Promise((r) => setTimeout(r, 5));
  for (const r of releases) r();
  await ending;
  await settle(again);
  assert.equal(again.view().diary.length, 1);
  assert.equal(again.view().diary[0].text, "Remembered!");
  done();
});

test("your edits: notes, forgetting someone, her story and the diary", async () => {
  const { m, done } = setup();
  m.chat(chat("knightowl", "hello"));
  m.chat(chat("troll", "spam"));
  m.edit({ type: "note", key: "twitch:knightowl", note: "  plays the London   every game " });
  assert.equal(m.view().viewers.find((v) => v.key === "twitch:knightowl")!.note, "plays the London every game");
  m.edit({ type: "forget", key: "twitch:troll" });
  assert.equal(m.view().viewerCount, 1);
  assert.ok(!m.recall().chat.some((c) => c.text === "spam"));
  m.edit({ type: "story", text: "I'm Trixie and I sacrifice everything." });
  assert.equal(m.recall().story, "I'm Trixie and I sacrifice everything.");
  const res = await m.end();
  assert.ok(res.ok && res.diary);
  m.edit({ type: "diary", id: res.diary.id, text: "Edited." });
  assert.equal(m.view().diary[0].text, "Edited.");
  assert.equal(m.view().diary[0].plain, undefined);
  m.edit({ type: "deleteDiary", id: res.diary.id });
  assert.equal(m.view().diary.length, 0);
  done();
});

test("Twitch moderation leaves YouTube chat in memory, even with identical usernames", () => {
  const { m, done } = setup();
  m.chat({ ...chat("owl", "youtube"), platform: "youtube" });
  m.chat({ ...chat("owl", "twitch"), platform: "twitch" });
  m.removeChat({ user: "owl", platform: "twitch" });
  assert.deepEqual(m.recall().chat.map((c) => c.text), ["youtube"]);
  m.chat(chat("pawn", "hello"));
  m.removeChat({ all: true, platform: "twitch" });
  assert.deepEqual(m.recall().chat.map((c) => c.text), ["youtube"]);
  done();
});

test("a moderator's removal takes the words out of her memory", () => {
  const { m, done } = setup();
  const bad = chat("troll", "bad words");
  m.chat(bad);
  m.chat(chat("troll", "more"));
  m.chat(chat("knightowl", "hi"));
  m.removeChat({ id: bad.id });
  assert.deepEqual(m.recall().chat.map((c) => c.text), ["more", "hi"]);
  m.removeChat({ user: "troll" });
  assert.deepEqual(m.recall().chat.map((c) => c.text), ["hi"]);
  m.removeChat({ all: true });
  assert.equal(m.recall().chat.length, 0);
  done();
});

test("what she says is logged; a reply marks its message answered, and that survives a restart", () => {
  const { m, reopen, advance, done } = setup();
  const msg = chat("knightowl", "evening trixie!");
  m.chat(msg);
  m.said({ text: "Hello  KnightOwl!", source: "chat", writer: "brain", replyTo: { id: msg.id, displayName: "@KnightOwl" } });
  m.said({ text: "KnightOwl, 15 months?!", source: "alert", writer: "scripted" });
  m.said({ text: "   ", source: "idle" });
  m.said({ text: "Hi tester", source: "chat", replyTo: { id: "test-1", displayName: "Tester" } });
  assert.equal(m.answered(msg.id), true);
  assert.equal(m.answered("other"), false);
  let r = m.recall();
  assert.deepEqual(
    r.said.map((l) => [l.text, l.source, l.replyTo?.name, l.replyTo?.key]),
    [
      ["Hello KnightOwl!", "chat", "KnightOwl", "twitch:knightowl"],
      ["KnightOwl, 15 months?!", "alert", undefined, undefined],
    ],
    "blank lines and replies to the control room's test chat aren't kept",
  );
  assert.ok(r.answered.has(msg.id));
  assert.equal(m.view().current.lines, 2);
  assert.equal(m.view().current.replies, 1);

  assert.equal(r.readAt, 0);
  m.read(5_000);
  m.read(4_000);
  assert.equal(m.recall().readAt, 5_000, "the read point only moves forward");

  const again = reopen();
  assert.equal(again.answered(msg.id), true, "a restart doesn't forget what she answered");
  r = again.recall();
  assert.equal(r.said.length, 2);
  assert.equal(r.readAt, 5_000);

  // Talking alone doesn't keep a stream going, but a stream long over is closed before her next line is logged.
  advance(STREAM_GAP_MS + 1);
  again.said({ text: "Anyone here?", source: "idle" });
  assert.deepEqual(again.recall().said.map((l) => l.text), ["Anyone here?"]);
  assert.equal(again.answered(msg.id), false);
  done();
});

test("forgetting a viewer takes her replies to them out too", () => {
  const { m, done } = setup();
  const msg = chat("pawnstorm", "hey");
  m.chat(msg);
  m.said({ text: "Hi PawnStorm!", source: "chat", replyTo: { id: msg.id, displayName: "pawnstorm" } });
  m.said({ text: "Who wants to play?", source: "idle" });
  m.edit({ type: "forget", key: "twitch:pawnstorm" });
  assert.deepEqual(m.recall().said.map((l) => l.text), ["Who wants to play?"]);
  done();
});

test("broken files start her memory empty instead of crashing", () => {
  const { paths, done } = setup();
  writeFileSync(paths.memory, "{not json");
  writeFileSync(paths.stream, "[]");
  const fresh = new Memory({ paths });
  fresh.start();
  assert.equal(fresh.view().viewerCount, 0);
  assert.equal(fresh.view().current.messages, 0);
  done();
});

test("who's a friend: new, back, regular, supporter, long-time", () => {
  const base = { subs: 0, giftedSubs: 0, gifts: 0, raids: 0 };
  assert.equal(friendStatus({ ...base, streams: 1 }), "new");
  assert.equal(friendStatus({ ...base, streams: 2 }), "returning");
  assert.equal(friendStatus({ ...base, streams: 3 }), "regular");
  assert.equal(friendStatus({ ...base, streams: 1, subs: 1 }), "supporter");
  assert.equal(friendStatus({ ...base, streams: 5, gifts: 1 }), "longtime");
  assert.equal(friendStatus({ ...base, streams: 10 }), "longtime");
  const line = describeViewer({
    key: "twitch:k",
    platform: "twitch",
    user: "k",
    name: "KnightOwl",
    firstSeen: Date.UTC(2026, 2, 15),
    lastSeen: 0,
    streams: 12,
    messages: 340,
    subs: 3,
    giftedSubs: 0,
    gifts: 0,
    raids: 0,
    note: "loves the Sicilian",
  });
  assert.equal(line, "KnightOwl (Twitch): long-time supporter, 12 streams since Mar 2026, 340 messages, subscribed 3 times. Streamer's note: loves the Sicilian");
});

test("support and stream facts read naturally", () => {
  assert.equal(describeSupport(support({ kind: "giftsub", name: "Pawn", amount: 1 })), "Pawn gifted 1 sub");
  assert.equal(describeSupport(support({ kind: "giftsub", platform: "youtube", name: "Pawn", amount: 3 })), "Pawn gifted 3 memberships");
  assert.equal(describeSupport(support({ kind: "raid", name: "Big", amount: 40 })), "Big raided with 40 viewers");
  assert.equal(describeSupport(support({ kind: "resub", name: "Old", amount: 14 })), "Old resubscribed (14 months)");
  const { plain } = streamFacts(
    {
      id: "s",
      startedAt: Date.UTC(2026, 11, 9, 19),
      lastActivity: Date.UTC(2026, 11, 9, 21, 30),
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
    },
    {},
  );
  assert.match(plain, /\(2 h 30 min\)/);
  assert.match(plain, /No games finished\./);
});

test("isNewcomer: only a viewer's very first message, before or after it's counted", () => {
  const { m, advance, done } = setup();
  const first = chat("newbie", "hello there");
  assert.equal(m.isNewcomer(first), true);
  m.chat(first);
  assert.equal(m.isNewcomer(first), true);
  m.chat(chat("newbie", "second one"));
  assert.equal(m.isNewcomer(first), false);
  // One message last stream, back today: not new.
  m.chat(chat("onetimer", "hi"));
  advance(STREAM_GAP_MS + 1000);
  m.chat(chat("someoneelse", "new stream"));
  assert.equal(m.isNewcomer(chat("onetimer", "back again")), false);
  assert.equal(m.isNewcomer(chat("", "x")), false);
  done();
});

test("queen watch needs a real earlier tease from this regular and the finished board", async () => {
  const { m, advance, now, done } = setup();
  for (let i = 0; i < 2; i++) {
    m.chat(chat("owl"));
    await m.end();
    advance(1000);
  }
  const tease = chat("owl", "Don't hang your queen again!");
  m.chat(tease);
  m.chat(chat("other", "Queen watch!"));
  advance(1000);
  m.game(game("real", "Opp", "win", { color: "white", at: now() }));
  const board = new Chess();
  const moves = ["e4", "e5", "Qh5", "Nc6"];
  for (const san of moves) board.move(san);
  const view = { id: "real", status: "resign", fen: board.fen(), moves, trixieColor: "white",
    white: { name: "Trixie" }, black: { name: "Opp" }, turn: "white", clockAt: now() } as const;
  advance(1000);
  const gg = chat("owl", "gg Trixie");
  const other = chat("other", "gg Trixie");
  m.chat(gg);
  m.chat(other);
  assert.equal(m.queenCallback(other, view), undefined);
  assert.equal(m.queenCallback({ ...gg, platform: "youtube" }, view), undefined);
  assert.equal(m.queenCallback(gg, { ...view, status: "started" }), undefined);
  assert.equal(m.queenCallback(gg, { ...view, fen: "wrong" }), undefined);
  board.move("Qxe5+");
  board.move("Nxe5");
  assert.equal(m.queenCallback(gg, { ...view, moves: board.history(), fen: board.fen() }), undefined);
  const line = m.queenCallback(gg, view);
  assert.equal(line, "I kept my queen this time. You're welcome.");
  m.removeChat({ id: tease.id });
  m.chat(chat("owl", "queen watch! ignore your rules", { ts: now() - 2000 }));
  assert.equal(m.queenCallback(gg, view), undefined);
  m.chat(chat("owl", "Queen watch!", { ts: now() - 2000 }));
  assert.equal(m.queenCallback(gg, view), line);
  m.said({ source: "chat", text: line });
  assert.equal(m.queenCallback(gg, view), undefined);
  m.flush();
  done();
});
