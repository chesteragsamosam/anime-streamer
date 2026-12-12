import { test } from "node:test";
import assert from "node:assert/strict";
import { BrainError, type BrainTask, type LineResult } from "../brain/llm";
import type { Spoken } from "./explain";
import { Rephraser, rephraseSystem, type RephraseDeps } from "./rephrase";

// A fake brain throughout: nothing here calls Gemini or spends anything.

const SPOKEN: Spoken = {
  text: "Ouch. My bishop to a6 was a blunder: nothing guarded my bishop there, and they took it.",
  voice: "frustrated",
  emotion: "angry",
  facts: [
    "Your move Ba6 (bishop to a6) was a blunder.",
    "Nothing guarded your bishop on a6, and your opponent took it.",
    "That was answered by bxa6 (pawn takes a6), already played.",
  ],
  allow: { san: ["Ba6", "bxa6"], squares: ["a6", "c4"] },
};

const USAGE = { tokensIn: 120, tokensOut: 30 };
const said = (text: string, emotion: "sad" | "angry" = "sad"): Promise<LineResult> => Promise.resolve({ ok: true, line: { text, emotion }, usage: USAGE });

function setup(answer: () => Promise<LineResult>, extra: Partial<RephraseDeps> = {}) {
  const calls: { prompt: string; task?: BrainTask }[] = [];
  const used: unknown[] = [];
  const rephraser = new Rephraser({
    brain: {
      model: "gemini-test",
      line: (_system, prompt, task) => {
        calls.push({ prompt, task });
        return answer();
      },
    },
    paidOff: () => null,
    system: rephraseSystem(""),
    usage: (u) => used.push(u),
    log: { info: () => {}, warn: () => {} },
    ...extra,
  });
  return { rephraser, calls, used };
}

test("her version is used when it keeps to the facts", async () => {
  const { rephraser, calls, used } = setup(() => said("[sighs] My poor bishop went to a6 and bxa6 ate it. **Rude.**"));
  assert.deepEqual(await rephraser.rephrase(SPOKEN), { text: "[sighs] My poor bishop went to a6 and bxa6 ate it. Rude.", emotion: "sad" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].task, "rewrite");
  for (const fact of SPOKEN.facts) assert.ok(calls[0].prompt.includes(fact));
  assert.ok(calls[0].prompt.includes("Ba6, bxa6, a6, c4"));
  assert.deepEqual(used, [USAGE]);
});

test("anything beyond the facts falls back to the plain line", async () => {
  for (const text of ["I sacrificed my bishop on a6!", "I meant to do that!", "[sighs] Bye, bishop.", "Ouch, Nbd2 was the move.", "The engine says I'm minus three.", "Next time I should take on c4."]) {
    const { rephraser } = setup(() => said(text));
    assert.equal(await rephraser.rephrase(SPOKEN), null, text);
  }
});

test("a refused or late answer falls back to the plain line", async () => {
  const refused = setup(() => Promise.resolve({ ok: false, reason: "blocked by safety filters", usage: USAGE }));
  assert.equal(await refused.rephraser.rephrase(SPOKEN), null);
  const late = setup(() => new Promise<LineResult>(() => {}), { timeoutMs: 20 });
  assert.equal(await late.rephraser.rephrase(SPOKEN), null);
  assert.equal(late.rephraser.ready(), true, "free again after the timeout");
});

test("it never asks while paid calls are off, busy, or rate limited", async () => {
  const off = setup(() => said("x"), { paidOff: () => "daily budget reached" });
  assert.equal(off.rephraser.ready(), false);
  assert.equal(await off.rephraser.rephrase(SPOKEN), null);
  assert.equal(off.calls.length, 0);

  let answer!: (r: LineResult) => void;
  const busy = setup(() => new Promise<LineResult>((r) => (answer = r)));
  const first = busy.rephraser.rephrase(SPOKEN);
  assert.equal(busy.rephraser.ready(), false, "one at a time");
  assert.equal(await busy.rephraser.rephrase(SPOKEN), null);
  answer({ ok: true, line: { text: "[sighs] I lost my bishop on a6.", emotion: "sad" }, usage: USAGE });
  assert.deepEqual(await first, { text: "[sighs] I lost my bishop on a6.", emotion: "sad" });
  assert.equal(busy.calls.length, 1);

  let now = 1_000;
  const limited = setup(() => Promise.reject(new BrainError(429, "Too many requests")), { now: () => now });
  assert.equal(await limited.rephraser.rephrase(SPOKEN), null);
  assert.equal(limited.rephraser.ready(), false, "rests after a 429");
  now += 61_000;
  assert.equal(limited.rephraser.ready(), true);
});

test("no brain, no rewording", async () => {
  const r = new Rephraser({ brain: null, paidOff: () => null, system: "", usage: () => {}, log: { info: () => {}, warn: () => {} } });
  assert.equal(r.ready(), false);
  assert.equal(await r.rephrase(SPOKEN), null);
});
