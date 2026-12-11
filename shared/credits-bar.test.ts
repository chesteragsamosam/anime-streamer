import { test } from "node:test";
import assert from "node:assert/strict";
import { creditsBar, fmtPct, type VoiceSpend } from "./voice";

const spend = (credits: number, text = "hi", at = 0): VoiceSpend => ({ at, credits, text });

test("the bar: left, this stream's lines (newest first), and what was used before", () => {
  // 100,000 credits, 10,000 used in all, 600 of them by this stream's two lines.
  const bar = creditsBar(100_000, 10_000, [spend(200, "first", 1), spend(400, "second", 2)]);
  assert.equal(bar.left, 90_000);
  assert.equal(bar.leftPct, 90);
  assert.equal(bar.before, 9_400);
  assert.equal(bar.session, 600);
  assert.deepEqual(bar.slices.map((s) => [s.label, s.credits, s.pct]), [["second", 400, 0.4], ["first", 200, 0.2]]);
  assert.equal(bar.last?.label, "second");
});

test("a balance that hasn't caught up with the last line still counts it, once", () => {
  // The balance still says 9,600 used, but this stream already spent 600 on top of 9,400.
  const lagging = creditsBar(100_000, 300, [spend(600)]);
  assert.equal(lagging.left, 99_400);
  assert.equal(lagging.before, 0);
});

test("many lines: the oldest are grouped into one slice", () => {
  const bar = creditsBar(1_000, 100, Array.from({ length: 10 }, (_, i) => spend(10, `l${i}`, i)), 4);
  assert.deepEqual(bar.slices.map((s) => s.label), ["l9", "l8", "l7", "7 earlier lines"]);
  assert.equal(bar.slices[3].credits, 70);
});

test("percentages keep enough digits for one line", () => {
  assert.equal(fmtPct(0), "0%");
  assert.equal(fmtPct(0.004), "<0.01%");
  assert.equal(fmtPct(0.312), "0.31%");
  assert.equal(fmtPct(2.34), "2.3%");
  assert.equal(fmtPct(87.4), "87%");
});
