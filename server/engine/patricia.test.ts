import { test } from "node:test";
import assert from "node:assert/strict";
import { enginePath, engineInstalled } from "../config";
import { PatriciaEngine } from "./patricia";

/** A blitz-ish clock: the engine picks its own think time from it. */
const clock = (ms: number) => ({ wtime: ms, btime: ms, winc: 0, binc: 0 });

// Runs the real binary; skipped when it isn't installed.
test("Patricia plays from real clocks and finds a mate", { skip: !engineInstalled && "Patricia not installed" }, async () => {
  const engine = new PatriciaEngine({ path: enginePath, threads: 1, hashMb: 16, skillLevel: 21, moveOverheadMs: 150 });
  try {
    await engine.start();
    await engine.newGame();

    const t0 = Date.now();
    const opening = await engine.search({ moves: ["e2e4", "e7e5"], clock: clock(10_000) });
    const used = Date.now() - t0;
    assert.match(opening.move ?? "", /^[a-h][1-8][a-h][1-8][qrbn]?$/);
    // Patricia's hard limit is 80% of (10 s − overhead); it must stay well inside the clock.
    assert.ok(used < 8_000, `took ${used} ms on a 10 s clock`);

    // White mates in one: Qh5xf7#.
    const mate = await engine.search({ moves: ["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6"], clock: clock(5_000) });
    assert.equal(mate.move, "h5f7");
    assert.deepEqual(mate.score, { mate: 1 });

    // Low on time it still answers quickly.
    const t1 = Date.now();
    const scramble = await engine.search({ moves: ["d2d4"], clock: clock(600) });
    assert.match(scramble.move ?? "", /^[a-h][1-8][a-h][1-8]$/);
    assert.ok(Date.now() - t1 < 600, "answered inside a 0.6 s clock");

    // Weakened play still answers with a legal move.
    engine.setSkill(5);
    const weak = await engine.search({ moves: [], clock: clock(5_000) });
    assert.match(weak.move ?? "", /^[a-h][1-8][a-h][1-8]$/);
  } finally {
    await engine.quit();
  }
});
