import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE } from "../shared/dialogue";
import type { TalkWriter } from "../shared/types";
import { OwnTalk, holdMs } from "./own-talk";

const small = DIALOGUE.find((l) => l.priority < 75 && !l.trigger?.startsWith("grow_"))!;
const blunder = DIALOGUE.find((l) => l.trigger === "trixie_blunder")!;
const ending = DIALOGUE.find((l) => l.group === "end_win_mate")!;

function rig(mode: TalkWriter = "scripted", underPressure = () => false) {
  let talking = false;
  let now = 0;
  const said: string[] = [];
  const own = new OwnTalk({
    mode: () => mode,
    scripted: (line) => said.push(line.id),
    talking: () => talking,
    underPressure,
    urgentPriority: () => 75,
    now: () => now,
  });
  return {
    own,
    said,
    talk: (on: boolean) => (talking = on),
    wait: (ms: number) => (now += ms),
  };
}

test("own talk: never a new line while she's talking; a small moment is let go", () => {
  const r = rig();
  r.talk(true);
  assert.equal(r.own.say(small, "game"), false);
  r.talk(false);
  r.own.tick();
  assert.deepEqual(r.said, [], "dropped, not saved for later");
  assert.equal(r.own.say(small, "game"), true);
  assert.deepEqual(r.said, [small.id], "quiet: said at once");
});

test("own talk: a big moment waits for her to finish, the most important one only, while it's still news", () => {
  assert.ok(blunder.priority >= 75 && ending.priority > blunder.priority, "fixtures: a blunder is urgent, the result more so");
  const r = rig();
  r.talk(true);
  assert.equal(r.own.say(ending, "game"), true, "will be said once she's done");
  assert.equal(r.own.say(blunder, "game"), false, "a less important moment doesn't replace it");
  r.own.tick();
  assert.deepEqual(r.said, [], "still talking");
  r.wait(60_000);
  r.talk(false);
  r.own.tick();
  assert.deepEqual(r.said, [ending.id]);
  r.own.tick();
  assert.deepEqual(r.said, [ending.id], "said once");

  // A blunder that waits past its hold is old news.
  r.talk(true);
  r.own.say(blunder, "game");
  r.wait(holdMs(blunder) + 1);
  r.talk(false);
  r.own.tick();
  assert.deepEqual(r.said, [ending.id]);
});

test("own talk: off says nothing and keeps nothing", () => {
  const r = rig("off");
  r.talk(true);
  assert.equal(r.own.say(ending, "game"), false);
  r.talk(false);
  r.own.tick();
  assert.deepEqual(r.said, []);
});

test("own talk: an explanation is said as written, even when Gemini writes her talk", () => {
  const calls: [string, unknown][] = [];
  let talking = false;
  let mode: TalkWriter = "brain";
  const own = new OwnTalk({
    mode: () => mode,
    scripted: (line, _source, opts) => calls.push([line.id, opts]),
    talking: () => talking,
    urgentPriority: () => 75,
    now: () => 0,
  });
  const line = { ...blunder, id: "explain_g1_13", priority: 80, text: "Ouch. My bishop to a6 was a blunder." };
  assert.equal(own.say(line, "game", { asWritten: true }), true);
  assert.deepEqual(calls, [["explain_g1_13", { asWritten: true }]], "not sent to Gemini to write");

  // Like any big moment it waits for her to finish, and keeps how it's said.
  talking = true;
  assert.equal(own.say(line, "game", { asWritten: true, brainWritten: true }), true);
  talking = false;
  own.tick();
  assert.deepEqual(calls.at(-1), ["explain_g1_13", { asWritten: true, brainWritten: true }]);

  mode = "off";
  assert.equal(own.say(line, "game", { asWritten: true }), false, "off is off");
  assert.equal(calls.length, 2);
});

test("time trouble drops routine talk and late fallbacks but keeps urgent moves and reviews", () => {
  let low = true;
  const r = rig("scripted", () => low);
  assert.equal(r.own.say(small, "idle"), false);
  r.own.scripted(small, "game");
  assert.equal(r.own.say(blunder, "game"), true);
  assert.equal(r.own.say({ ...small, trigger: "review", id: "rook" }, "game", { asWritten: true, boardKey: "r" }), true);
  low = false;
  r.own.tick();
  assert.deepEqual(r.said, [blunder.id, "rook"]);
  assert.equal(r.own.say(small, "idle"), true);
});
