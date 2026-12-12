import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE } from "../../shared/dialogue";
import { FEELING_EMOTION, type FeelingKey } from "../../shared/feelings";
import type { GameView } from "../../shared/types";
import { FeelingTalk } from "./feeling-talk";

function game(cp: number | null, over: Partial<GameView> = {}): GameView {
  return {
    id: "g",
    fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    trixieColor: "white",
    white: { name: "Trixie", clockMs: 120_000 },
    black: { name: "Them", clockMs: 120_000 },
    turn: "black",
    moves: Array(12).fill("e4"),
    status: "started",
    clockAt: 0,
    evalHistory: cp === null ? [] : [{ ply: 11, cp }],
    ...over,
  };
}

function setup(gapSec = 5) {
  let now = 0;
  let quiet = true;
  let gap = gapSec;
  const said: string[] = [];
  const f = new FeelingTalk({ gapSec: () => gap, quiet: () => quiet, say: (l) => said.push(l.id), now: () => now, random: () => 0 });
  return {
    f,
    said,
    at: (ms: number) => (now = ms),
    talking: (on: boolean) => (quiet = !on),
    gap: (s: number) => (gap = s),
  };
}

test("every feeling she can have during a game has lines", () => {
  const inGame = (Object.keys(FEELING_EMOTION) as FeelingKey[]).filter((k) => !["waiting", "won", "lost", "tied", "cancelled"].includes(k));
  assert.equal(inGame.length, 11);
  for (const key of inGame) {
    const n = DIALOGUE.filter((l) => l.trigger === `feel_${key}`).length;
    assert.ok(n >= 10, `feel_${key} has ${n} lines`);
  }
});

test("after a few quiet seconds she says how she feels", () => {
  const t = setup(5);
  assert.equal(t.f.tick(game(0)), null, "the first tick starts the quiet clock");
  t.at(4_999);
  assert.equal(t.f.tick(game(0)), null);
  t.at(5_000);
  assert.equal(t.f.tick(game(0))?.trigger, "feel_thinkingHard");
  // The next one waits for the next quiet stretch; talking restarts it.
  t.at(7_000);
  t.talking(true);
  assert.equal(t.f.tick(game(400)), null);
  t.talking(false);
  t.at(11_999);
  assert.equal(t.f.tick(game(400)), null);
  t.at(12_000);
  assert.equal(t.f.tick(game(400))?.trigger, "feel_happy");
  // Before her first evaluation: the game just started.
  t.at(30_000);
  assert.equal(t.f.tick(game(null))?.trigger, "feel_starting");
});

test("she doesn't repeat herself while there are other lines", () => {
  const t = setup(1);
  t.f.tick(game(-400));
  for (let i = 1; i <= 10; i++) {
    t.at(i * 1_000);
    t.f.tick(game(-400));
  }
  assert.equal(t.said.length, 10);
  assert.equal(new Set(t.said).size, 10);
  assert.ok(t.said.every((id) => id.startsWith("feel_scared")));
});

test("0 means never; and nothing once the game is over or without a game", () => {
  const t = setup(0);
  t.at(60_000);
  assert.equal(t.f.tick(game(0)), null);
  t.gap(5);
  t.f.tick(null);
  t.at(120_000);
  assert.equal(t.f.tick(null), null);
  assert.equal(t.f.tick(game(0, { status: "mate", winner: "white" })), null);
});

test("a ticking clock below 15s leaves room for a fresh swing only once", () => {
  const { f, at } = setup();
  const g = game(0, { turn: "white", white: { name: "Trixie", clockMs: 16_000 } });
  at(2000);
  assert.equal(f.force(g), null);
  g.evalHistory!.push({ ply: 12, cp: 600 });
  assert.equal(f.force(g)?.trigger, "feel_goodNews");
  assert.equal(f.force(g), null);
  g.evalHistory!.push({ ply: 13, cp: -600 });
  g.moves.push("e5");
  assert.equal(f.force(g)?.trigger, "feel_badNews");
  g.white.clockMs = 60_000;
  g.evalHistory!.push({ ply: 14, cp: 0 }, { ply: 15, cp: 0 });
  assert.ok(f.force(g));
});
