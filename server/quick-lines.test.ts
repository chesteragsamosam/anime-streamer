import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE, lineContext } from "../shared/dialogue";
import { QUICK_ACTIONS, isQuickAction } from "../shared/quick";
import { QuickLines, placeLine } from "./quick-lines";

test("every quick button but reply and talk (her brain) has lines, from its own groups", () => {
  const q = new QuickLines({ random: () => 0 });
  for (const a of QUICK_ACTIONS) {
    if (a.id === "reply" || a.id === "talk") continue;
    const line = q.pick(a.id, false);
    assert.ok(line, `${a.id}: no line`);
    assert.ok(a.groups.includes(line.group), `${a.id}: ${line.id} isn't from ${a.groups.join(", ")}`);
  }
  assert.equal(q.pick("reply", false), null);
  assert.equal(q.pick("talk", false), null);
  assert.equal(isQuickAction("laugh"), true);
  assert.equal(isQuickAction("explode"), false);
});

test("a quick button doesn't repeat a line until it has said the others", () => {
  const q = new QuickLines({ random: () => 0 });
  const pool = DIALOGUE.filter((l) => l.group === "intro");
  const seen = new Set<string>();
  for (let i = 0; i < pool.length; i++) seen.add(q.pick("intro", false)!.id);
  assert.equal(seen.size, pool.length);
  // Then it goes around again, never the line it just said.
  const last = [...seen].at(-1);
  assert.notEqual(q.pick("intro", false)!.id, last);
});

test("lines that only fit after a result, or only during a game, wait for their moment", () => {
  const q = new QuickLines({ random: () => 0.99 });
  for (let i = 0; i < 80; i++) {
    for (const inGame of [false, true]) {
      const line = q.pick("follow", inGame)!;
      const ctx = lineContext(line);
      assert.ok(ctx === "any" || ctx === (inGame ? "game" : "lobby"), `${line.id} (${ctx}) said ${inGame ? "in a game" : "between games"}`);
    }
  }
});

test("placeLine: quick lines go next, in the order pressed, ahead of what was waiting", () => {
  const first = new Set(["q1", "q2"]);
  const list = [{ id: "a" }, { id: "b" }];
  placeLine(list, { id: "q1" }, (id) => first.has(id));
  placeLine(list, { id: "c" }, (id) => first.has(id));
  placeLine(list, { id: "q2" }, (id) => first.has(id));
  assert.deepEqual(list.map((s) => s.id), ["q1", "q2", "a", "b", "c"]);
});
