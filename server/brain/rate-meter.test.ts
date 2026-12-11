import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MeteredBrain, RateMeter, UsageLimitError } from "./rate-meter";
import { BrainError, type BrainModel } from "./llm";

const limits = { rpm: 2, tpm: 1_000, rpd: 3 };

function setup(start = Date.parse("2026-12-11T18:00:00Z")) {
  const dir = mkdtempSync(join(tmpdir(), "gemini-usage-"));
  const path = join(dir, "gemini-usage.json");
  let now = start;
  const clock = { get: () => now, add: (ms: number) => void (now += ms) };
  return { dir, path, clock, meter: () => new RateMeter(path, clock.get), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("counts requests and tokens a minute and a day, and the minute window moves on", () => {
  const t = setup();
  try {
    const m = t.meter();
    m.start().done(300);
    t.clock.add(30_000);
    m.start().done(200);
    assert.deepEqual(
      (({ requestsMinute, tokensMinute, requestsToday, tokensToday }) => ({ requestsMinute, tokensMinute, requestsToday, tokensToday }))(m.view(limits)),
      { requestsMinute: 2, tokensMinute: 500, requestsToday: 2, tokensToday: 500 },
    );
    t.clock.add(31_000);
    assert.equal(m.view(limits).requestsMinute, 1, "the first call is over a minute old");
    assert.equal(m.view(limits).tokensMinute, 200);
  } finally {
    t.cleanup();
  }
});

test("stops before a limit: per minute, tokens, then the day; 0 means no limit", () => {
  const t = setup();
  try {
    const m = t.meter();
    m.start().done(10);
    assert.equal(m.blocked(limits), null);
    m.start().done(10);
    assert.match(m.blocked(limits) ?? "", /per-minute limit reached \(2\/2/);
    assert.equal(m.blocked({ ...limits, rpm: 0 }), null, "0 = no limit");
    t.clock.add(61_000);
    m.start().done(1_000);
    assert.match(m.blocked(limits) ?? "", /daily limit reached \(3\/3/);
    assert.match(m.blocked({ ...limits, rpd: 0 }) ?? "", /token limit reached/);
  } finally {
    t.cleanup();
  }
});

test("today's count survives a restart and starts over at midnight Pacific", () => {
  const t = setup(Date.parse("2026-12-11T07:00:00Z")); // 11 PM Pacific, Dec 10
  try {
    t.meter().start().done(42);
    assert.deepEqual(JSON.parse(readFileSync(t.path, "utf8")), { day: "2026-12-10", requests: 1, tokens: 42 });
    assert.equal(t.meter().view(limits).requestsToday, 1, "read back after a restart");
    t.clock.add(2 * 3_600_000); // 1 AM Pacific, Dec 11
    const later = t.meter();
    assert.equal(later.view(limits).requestsToday, 0);
    assert.equal(later.view(limits).day, "2026-12-11");
  } finally {
    t.cleanup();
  }
});

test("the metered brain: Gemini calls are counted and stopped at the limit; OpenAI passes through", async () => {
  const t = setup();
  try {
    const m = t.meter();
    let calls = 0;
    let gemini = true;
    let fail = false;
    const inner: BrainModel = {
      model: "gemini-2.5-flash",
      line: async () => {
        calls++;
        if (fail) throw new BrainError(429, "429: quota");
        return { ok: true, line: { text: "hi", emotion: "happy" }, usage: { tokensIn: 100, tokensOut: 20 } };
      },
    };
    let changes = 0;
    const brain = new MeteredBrain(inner, m, { limits: () => ({ rpm: 0, tpm: 0, rpd: 2 }), isGemini: () => gemini, changed: () => changes++ });
    await brain.line("s", "p");
    assert.equal(m.view(limits).tokensToday, 120);
    assert.ok(changes > 0, "the control room hears about it");
    fail = true;
    await assert.rejects(brain.line("s", "p"), BrainError);
    assert.ok(m.view(limits).limitedAt, "a 429 from Google is noted");
    fail = false;
    await assert.rejects(brain.line("s", "p"), UsageLimitError, "2 of 2 today: not sent");
    assert.equal(calls, 2);
    gemini = false;
    await brain.line("s", "p");
    assert.equal(calls, 3, "OpenAI isn't held to Gemini's limits");
    assert.equal(m.view(limits).requestsToday, 2);
  } finally {
    t.cleanup();
  }
});
