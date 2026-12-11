import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE } from "../shared/dialogue";
import type { TalkWriter } from "../shared/types";
import { OwnTalk, holdMs } from "./own-talk";

const small = DIALOGUE.find((l) => l.priority < 75 && !l.trigger?.startsWith("grow_"))!;
const blunder = DIALOGUE.find((l) => l.trigger === "trixie_blunder")!;
const ending = DIALOGUE.find((l) => l.group === "end_win_mate")!;

function rig(mode: TalkWriter = "scripted") {
  let talking = false;
  let now = 0;
  const said: string[] = [];
  const own = new OwnTalk({
    mode: () => mode,
    scripted: (line) => said.push(line.id),
    talking: () => talking,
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
