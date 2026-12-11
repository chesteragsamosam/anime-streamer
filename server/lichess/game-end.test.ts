import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE } from "../../shared/dialogue";
import { EndLines, endTriggers } from "./game-end";

test("each ending maps to its lines, most specific first", () => {
  assert.deepEqual(endTriggers("mate", "win"), ["end_win_mate", "end_win"]);
  assert.deepEqual(endTriggers("resign", "loss"), ["end_loss_resign", "end_loss"]);
  assert.deepEqual(endTriggers("outoftime", "win"), ["end_win_time", "end_win"]);
  // The opponent leaving (timeout) or a variant ending: the general lines.
  assert.deepEqual(endTriggers("timeout", "win"), ["end_win"]);
  assert.deepEqual(endTriggers("stalemate", "draw"), ["end_stalemate", "end_draw"]);
  assert.deepEqual(endTriggers("draw", "draw"), ["end_draw"]);
  assert.deepEqual(endTriggers("outoftime", "draw"), ["end_draw"]);
  assert.deepEqual(endTriggers("aborted", null), ["end_aborted"]);
  assert.deepEqual(endTriggers("started", null), []);
});

test("every ending she can reach has a paragraph", () => {
  const endings: [string, "win" | "loss" | "draw" | null][] = [
    ["mate", "win"], ["resign", "win"], ["outoftime", "win"], ["timeout", "win"], ["cheat", "win"],
    ["mate", "loss"], ["resign", "loss"], ["outoftime", "loss"], ["timeout", "loss"],
    ["draw", "draw"], ["stalemate", "draw"], ["insufficientMaterialClaim", "draw"], ["aborted", null],
  ];
  const lines = new EndLines({ random: () => 0 });
  for (const [status, result] of endings) {
    const line = lines.pick(status, result);
    assert.ok(line, `${status}/${result}`);
    assert.ok(line.script?.startsWith("["), `${line.id} is tagged`);
  }
  assert.equal(lines.pick("mate", "win")?.trigger, "end_win_mate");
});

test("she doesn't repeat herself while there's another paragraph", () => {
  const lines = new EndLines({ random: () => 0 });
  const pool = DIALOGUE.filter((l) => l.trigger === "end_win_mate").length;
  const said = Array.from({ length: pool }, () => lines.pick("mate", "win")?.id);
  assert.equal(new Set(said).size, pool);
  // A disabled group falls back to the general lines for the result.
  const onlyGeneral = new EndLines({ lines: DIALOGUE.map((l) => (l.trigger === "end_loss_time" ? { ...l, enabled: false } : l)) });
  assert.equal(onlyGeneral.pick("outoftime", "loss")?.trigger, "end_loss");
});
