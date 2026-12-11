import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE, type DialogueLine } from "../shared/dialogue";
import type { BrainSettings } from "../shared/types";
import { AFTER_WIN_MS, ENGAGE_TRIGGERS, Engage, QUIET_MS } from "./engage";

const MIN = 60_000;

function setup(over: Partial<Pick<BrainSettings, "subscribeAfterWin" | "memberInviteMin" | "chatQuietMin">> = {}) {
  let now = 1_000_000;
  const o = { on: true, quiet: true, busyGame: false, accept: true };
  const said: DialogueLine[] = [];
  const settings = { subscribeAfterWin: true, memberInviteMin: 20, chatQuietMin: 5, ...over };
  const e = new Engage({
    settings: () => settings,
    on: () => o.on,
    quiet: () => o.quiet,
    busyGame: () => o.busyGame,
    say: (line) => {
      if (!o.accept) return false;
      said.push(line);
      return true;
    },
    now: () => now,
    random: () => 0,
  });
  /** Ticks every second for `ms`; returns the triggers said meanwhile. */
  const run = (ms: number) => {
    const before = said.length;
    for (let t = 0; t < ms; t += 1000) {
      now += 1000;
      e.tick();
    }
    return said.slice(before).map((l) => l.trigger);
  };
  return { e, o, said, settings, run };
}

test("every growing-the-channel moment has lines in the library", () => {
  for (const trigger of Object.values(ENGAGE_TRIGGERS)) assert.ok(DIALOGUE.filter((l) => l.trigger === trigger).length >= 8, trigger);
});

test("after a win she invites chat to subscribe once it's quiet, once", () => {
  const { e, run } = setup({ memberInviteMin: 0, chatQuietMin: 0 });
  e.won();
  assert.deepEqual(run(QUIET_MS - 1000), []);
  assert.deepEqual(run(2000), [ENGAGE_TRIGGERS.afterWin]);
  assert.deepEqual(run(60_000), []);
});

test("the subscribe ask waits while she's talking and is dropped once the win is old news", () => {
  const { e, o, run } = setup({ memberInviteMin: 0, chatQuietMin: 0 });
  e.won();
  o.quiet = false;
  run(AFTER_WIN_MS + 1000);
  o.quiet = true;
  assert.deepEqual(run(30_000), []);
});

test("switched off, no subscribe ask", () => {
  const { e, run } = setup({ subscribeAfterWin: false, memberInviteMin: 0, chatQuietMin: 0 });
  e.won();
  assert.deepEqual(run(30_000), []);
});

test("a members invite every memberInviteMin, never during a fast game", () => {
  const { e, o, run } = setup({ chatQuietMin: 0 });
  assert.deepEqual(run(19 * MIN), []);
  o.busyGame = true;
  assert.deepEqual(run(3 * MIN), []);
  o.busyGame = false;
  assert.deepEqual(run(10_000), [ENGAGE_TRIGGERS.memberInvite]);
  assert.deepEqual(run(19 * MIN), []);
  assert.deepEqual(run(2 * MIN), [ENGAGE_TRIGGERS.memberInvite]);
  void e;
});

test("chat quiet: she asks a question, then waits twice as long, and a chat message resets it", () => {
  const { e, run } = setup({ memberInviteMin: 0 });
  assert.deepEqual(run(4 * MIN), []);
  assert.deepEqual(run(MIN + 1000), [ENGAGE_TRIGGERS.chatQuestion]);
  assert.deepEqual(run(9 * MIN), []);
  assert.deepEqual(run(MIN + 1000), [ENGAGE_TRIGGERS.chatQuestion]);
  e.chat();
  assert.deepEqual(run(4 * MIN), []);
  assert.deepEqual(run(MIN + 1000), [ENGAGE_TRIGGERS.chatQuestion]);
});

test("nothing when her own talk is off; a refused line is tried again later", () => {
  const { e, o, run } = setup({ memberInviteMin: 0, chatQuietMin: 0 });
  o.on = false;
  e.won();
  assert.deepEqual(run(30_000), []);
  o.on = true;
  o.accept = false;
  assert.deepEqual(run(10_000), []);
  o.accept = true;
  assert.deepEqual(run(2_000), [ENGAGE_TRIGGERS.afterWin]);
});

test("she doesn't repeat a line while others are fresh", () => {
  const { e, said, run } = setup({ memberInviteMin: 0, chatQuietMin: 0 });
  for (let i = 0; i < 4; i++) {
    e.won();
    run(10_000);
  }
  assert.equal(new Set(said.map((l) => l.id)).size, 4);
});
