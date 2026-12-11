import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultGameTalk, estimatedMinutes, isFeelingLine, isFillerLine, isMusingLine, mergeGameTalk, talkStyle } from "./game-talk";
import type { GameView } from "./types";

function game(minutes: number | null, incSec: number, clockMs?: number, over: Partial<GameView> = {}): GameView {
  return {
    id: "g",
    fen: "8/8/8/8/8/8/8/8 w - - 0 1",
    trixieColor: "white",
    white: { name: "Trixie", clockMs },
    black: { name: "Them", clockMs },
    turn: "black",
    moves: ["e4"],
    status: "started",
    clockLimit: minutes === null ? undefined : { initialMs: minutes * 60_000, incrementMs: incSec * 1000 },
    clockAt: 0,
    ...over,
  };
}

test("long games think out loud; fast games and a low clock comment on moves", () => {
  const talk = defaultGameTalk();
  // Like Lichess: the time plus 40 increments.
  assert.equal(estimatedMinutes({ initialMs: 180_000, incrementMs: 2_000 }), 3 + 80 / 60);
  assert.equal(talkStyle(game(1, 0, 60_000), 0, talk), "moves", "1+0 bullet");
  assert.equal(talkStyle(game(3, 2, 180_000), 0, talk), "moves", "3+2 blitz");
  assert.equal(talkStyle(game(5, 3, 300_000), 0, talk), "moves", "5+3 is 7 minutes: under 8");
  assert.equal(talkStyle(game(10, 0, 600_000), 0, talk), "think", "10+0 rapid");
  assert.equal(talkStyle(game(null, 0), 0, talk), "think", "no clock: a long game");
  // A long game, but under 3 minutes left on her clock.
  assert.equal(talkStyle(game(15, 10, 179_000), 0, talk), "moves");
  // Her clock runs on her turn: 3:05 shown, 10 s ago, is 2:55 now.
  assert.equal(talkStyle(game(15, 10, 185_000, { turn: "white" }), 10_000, talk), "moves");
  assert.equal(talkStyle(game(15, 10, 185_000, { turn: "black" }), 10_000, talk), "think");
  // The settings move the lines.
  assert.equal(talkStyle(game(3, 2, 180_000), 0, { ...talk, longGameMin: 4 }), "think");
  assert.equal(talkStyle(game(15, 10, 179_000), 0, { ...talk, lowClockMin: 0 }), "think");
});

test("settings: numbers are kept in range, anything else is ignored", () => {
  const d = defaultGameTalk();
  assert.deepEqual(d, { longGameMin: 8, lowClockMin: 3, moveGapSec: 30, urgentPriority: 75, feelingGapSec: 5, maxSilenceSec: 30 });
  assert.deepEqual(mergeGameTalk(d, { moveGapSec: 45 }), { ...d, moveGapSec: 45 });
  assert.deepEqual(mergeGameTalk(d, { moveGapSec: -1, feelingGapSec: 9999, urgentPriority: "high", lowClockMin: NaN }), {
    ...d,
    moveGapSec: 0,
    feelingGapSec: 120,
  });
  assert.deepEqual(mergeGameTalk(d, null), d);
});

test("filler talk is the musings and the feelings", () => {
  assert.ok(isMusingLine("muse_tense_2") && isFillerLine("muse_tense_2"));
  assert.ok(isFeelingLine("feel_happy_3") && isFillerLine("feel_happy_3"));
  assert.ok(!isFillerLine("move_check_4") && !isFillerLine(undefined));
});
