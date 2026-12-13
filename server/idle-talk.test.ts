import { test } from "node:test";
import assert from "node:assert/strict";
import { isTwitchFollowLine, lineContext, type DialogueLine } from "../shared/dialogue";
import type { GameView, SessionGame } from "../shared/types";
import { AFTER_GAME_MS, IdleTalk, ROTATION, gameMoments, readSituation, type StreamSituation } from "./idle-talk";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const ENDGAME = "4k3/pp3r2/8/8/8/8/PP3R2/4K3 w - - 0 40";

function view(over: Partial<GameView> = {}): GameView {
  return {
    id: "g",
    fen: START,
    trixieColor: "white",
    white: { name: "Trixie", clockMs: 300_000 },
    black: { name: "Them", clockMs: 300_000 },
    turn: "white",
    moves: Array(20).fill("e4"),
    status: "started",
    clockAt: 0,
    evalHistory: [{ ply: 19, cp: 0 }],
    ...over,
  };
}

test("the stream's situation: a game, a game lining up, waiting, or a break", () => {
  const v = view();
  assert.equal(readSituation({ game: { view: v, style: "moves" }, lobby: { kind: "playing" }, takingGames: true }).kind, "game");
  assert.deepEqual(readSituation({ game: null, lobby: { kind: "liningUp", opponent: "x", sent: true }, takingGames: true }), { kind: "liningUp", sent: true });
  assert.deepEqual(readSituation({ game: null, lobby: { kind: "playing" }, takingGames: true }), { kind: "liningUp", sent: false });
  assert.equal(readSituation({ game: null, lobby: { kind: "waiting" }, takingGames: true }).kind, "waiting");
  assert.equal(readSituation({ game: null, lobby: { kind: "waiting" }, takingGames: false }).kind, "break");
  // Still talking about the last game (her ending, her review on the board): not waiting yet.
  assert.equal(readSituation({ game: null, lobby: { kind: "wrappingUp" }, takingGames: true }).kind, "wrappingUp");
});

test("while she wraps up the last game (her review), no call for an opponent: the after-game word waits too", () => {
  let situation: StreamSituation = { kind: "wrappingUp" };
  const last: SessionGame = { id: "g-win", opponent: "x", result: "win", how: "Checkmate", at: 0 };
  const s = setup(() => situation, { lastGame: () => last });
  s.run(10);
  assert.deepEqual(s.said, [], "quiet while the review is on");
  situation = { kind: "waiting" };
  s.run(1);
  const first = s.said[0] as DialogueLine | undefined;
  assert.ok(first && (first.trigger === "lobby_after_win" || lineContext(first) === "after_win"), first?.id);
});

test("the moment on the board: clocks, opening or endgame, the position, whose turn", () => {
  assert.deepEqual(gameMoments(view({ moves: ["e4"] }), 0), ["opening_phase", "position_balanced"]);
  assert.deepEqual(gameMoments(view({ fen: ENDGAME, evalHistory: [{ ply: 39, cp: 500 }] }), 0), ["endgame_phase", "position_winning"]);
  // Their turn, their clock low; scores are White's: -500 is losing for her as White.
  assert.deepEqual(
    gameMoments(view({ turn: "black", black: { name: "Them", clockMs: 20_000 }, evalHistory: [{ ply: 19, cp: -500 }] }), 0),
    ["opponent_clock_low", "position_losing", "opponent_thinking"],
  );
  // Her clock runs on her turn: 35 s shown, 10 s ago, is 25 s now.
  assert.deepEqual(gameMoments(view({ white: { name: "Trixie", clockMs: 35_000 }, evalHistory: [] }), 10_000), ["own_clock_low"]);
});

function setup(situation: () => StreamSituation, over: { lastGame?: () => SessionGame | undefined; feeling?: boolean; musing?: boolean } = {}) {
  let now = 0;
  const said: DialogueLine[] = [];
  const botSaid: string[] = [];
  const fake = (id: string) => ({ id, text: id, category: "feeling" }) as DialogueLine;
  const t = new IdleTalk({
    maxSilenceSec: () => 1,
    quiet: () => true,
    situation,
    lastGame: over.lastGame,
    forceMusing: over.musing ? () => (botSaid.push("musing"), fake("muse_tense_001")) : () => null,
    forceFeeling: over.feeling === false ? () => null : () => (botSaid.push("feeling"), fake("feel_happy_001")),
    say: (l) => said.push(l),
    now: () => now,
    random: () => 0,
  });
  t.tick();
  return {
    t,
    said,
    botSaid,
    /** Lets the silence run out `n` times. */
    run: (n: number) => {
      for (let i = 0; i < n; i++) {
        now += 1_000;
        t.tick();
      }
    },
    at: (ms: number) => (now = ms),
  };
}

const MOMENTS = new Set(["opponent_clock_low", "own_clock_low", "opening_phase", "endgame_phase", "position_winning", "position_losing", "position_balanced", "opponent_thinking"]);

test("in a game: how she feels, the moment on the board, in-game banter; never lobby talk", () => {
  const s = setup(() => ({ kind: "game", view: view({ turn: "black" }), style: "moves" }));
  s.run(40);
  assert.equal(s.botSaid.filter((x) => x === "feeling").length, 10, "a quarter of the time: how she feels");
  assert.equal(s.said.length, 30);
  for (const l of s.said) {
    if (l.trigger) assert.ok(MOMENTS.has(l.trigger), `${l.id}: ${l.trigger}`);
    else assert.ok(["any", "game"].includes(lineContext(l)), `${l.id} is ${lineContext(l)}`);
    assert.ok(!["audience", "long_form"].includes(l.category), `${l.id}: no promos or stories mid-game`);
  }
  // The moments follow the board: the opponent is thinking, it's balanced, it's the middlegame.
  const moments = new Set(s.said.map((l) => l.trigger).filter(Boolean));
  assert.ok(moments.has("position_balanced") && moments.has("opponent_thinking"));
  assert.ok(!moments.has("opening_phase") && !moments.has("position_winning"));

  // A long game: a musing first, when one is due.
  const long = setup(() => ({ kind: "game", view: view(), style: "think" }), { musing: true });
  long.run(1);
  assert.deepEqual(long.botSaid, ["musing"]);
});

test("between games: no board talk, the calls for an opponent only when she takes games", () => {
  const waiting = setup(() => ({ kind: "waiting" }));
  waiting.run(ROTATION.waiting.length * 6);
  assert.ok(waiting.said.every((l) => ["any", "lobby"].includes(lineContext(l))), "nothing about a board that isn't there");
  assert.ok(waiting.said.every((l) => !l.trigger || l.trigger === "waiting_for_game"));
  assert.ok(waiting.said.some((l) => l.trigger === "waiting_for_game"));
  assert.ok(waiting.said.some((l) => l.category === "long_form"), "a story now and then");
  assert.equal(new Set(waiting.said.map((l) => l.id)).size, waiting.said.length, "no repeats");

  const onBreak = setup(() => ({ kind: "break" }));
  onBreak.run(20);
  assert.ok(!onBreak.said.some((l) => l.trigger === "waiting_for_game"), "no 'anyone up for a game?' on a break");
  assert.ok(onBreak.said.some((l) => l.trigger === "lobby_break"));
  assert.ok(onBreak.said.every((l) => ["any", "lobby"].includes(lineContext(l))));

  const sent = setup(() => ({ kind: "liningUp", sent: true }));
  sent.run(4);
  assert.deepEqual(sent.said.map((l) => l.trigger ?? "short"), ["lobby_challenge_sent", "short", "lobby_challenge_sent", "short"]);
  const coming = setup(() => ({ kind: "liningUp", sent: false }));
  coming.run(1);
  assert.equal(coming.said[0].trigger, "lobby_challenge_coming");
});

test("right after a game, one word about how it went", () => {
  const game = (result: SessionGame["result"], at: number): SessionGame => ({ id: `g-${result}`, opponent: "x", result, how: "Checkmate", at });
  let last: SessionGame | undefined = game("win", 0);
  const s = setup(() => ({ kind: "waiting" }), { lastGame: () => last });
  s.run(3);
  const first = s.said[0];
  assert.ok(first.trigger === "lobby_after_win" || lineContext(first) === "after_win", first.id);
  assert.ok(s.said.slice(1).every((l) => !l.trigger?.startsWith("lobby_after")), "only once per game");
  // A loss: the after-a-loss lines, never the after-a-win ones.
  last = game("loss", 5_000);
  s.run(1);
  const loss = s.said.at(-1)!;
  assert.ok(loss.trigger === "lobby_after_loss" || lineContext(loss) === "after_loss", loss.id);
  // A game long gone gets nothing.
  last = game("draw", 0);
  s.at(AFTER_GAME_MS + 1);
  s.run(1);
  assert.ok(!s.said.at(-1)!.trigger?.startsWith("lobby_after"));
});

test("after-the-result lines never come up at the wrong time", () => {
  const s = setup(() => ({ kind: "waiting" }));
  s.run(200);
  assert.ok(s.said.every((l) => !["after_win", "after_loss"].includes(lineContext(l)) && !l.trigger?.startsWith("lobby_after")));
});

test("the silence clock: any talk restarts it, 0 lets her stay quiet", () => {
  let now = 0;
  let quiet = true;
  let max = 30;
  const said: DialogueLine[] = [];
  const t = new IdleTalk({ maxSilenceSec: () => max, quiet: () => quiet, situation: () => ({ kind: "waiting" }), say: (l) => said.push(l), now: () => now, random: () => 0 });
  t.tick();
  now = 29_999;
  assert.equal(t.tick(), null);
  now = 30_000;
  assert.ok(t.tick());
  quiet = false;
  now = 45_000;
  t.tick();
  quiet = true;
  now = 74_999;
  assert.equal(t.tick(), null);
  now = 75_000;
  assert.ok(t.tick());
  max = 0;
  now = 10 * 60_000;
  assert.equal(t.tick(), null);
  assert.equal(said.length, 2);
});

test("when Twitch is off, idle talk skips Twitch-only follow promos and after-game follow lines", () => {
  let now = 0;
  let situation: StreamSituation = { kind: "waiting" };
  let last: SessionGame | undefined;
  const said: DialogueLine[] = [];
  const t = new IdleTalk({
    maxSilenceSec: () => 1,
    quiet: () => true,
    situation: () => situation,
    lastGame: () => last,
    twitchActive: () => false,
    say: (l) => said.push(l),
    now: () => now,
    random: () => 0.99,
  });
  t.tick();
  for (let i = 0; i < 40; i++) {
    now += 1_000;
    t.tick();
  }
  situation = { kind: "break" };
  for (let i = 0; i < 20; i++) {
    now += 1_000;
    t.tick();
  }
  situation = { kind: "waiting" };
  last = { id: "g-win", opponent: "x", result: "win", how: "Checkmate", at: now };
  now += 1_000;
  t.tick();
  last = { id: "g-loss", opponent: "x", result: "loss", how: "Resigned", at: now };
  now += 1_000;
  t.tick();

  assert.ok(said.length > 0);
  for (const l of said) {
    assert.equal(isTwitchFollowLine(l), false, `${l.id}: ${l.text}`);
  }
});
