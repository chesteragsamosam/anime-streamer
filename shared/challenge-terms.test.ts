import { test } from "node:test";
import assert from "node:assert/strict";
import { challengeTerms, gameMinutes, lichessTerms, queueTerms, speedFits } from "./challenge-terms";
import type { ChallengeSettings } from "./types";

const base: ChallengeSettings = {
  speeds: ["bullet", "blitz", "rapid", "classical"],
  minInitialSec: 0,
  maxInitialSec: 10_800,
  minIncrementSec: 0,
  maxIncrementSec: 180,
  maxGameMin: 20,
  rated: true,
  casual: true,
  ratedSpeeds: ["bullet", "blitz", "rapid"],
  ratedBots: false,
  humans: true,
  bots: true,
  minRating: 0,
  maxRating: 4000,
  provisional: true,
  fromPosition: false,
  rematches: true,
  blocked: [],
};

test("the default rules, in her words", () => {
  assert.equal(
    lichessTerms(base),
    "On Lichess I take bullet, blitz and rapid games rated or casual, and a whole game has to fit in 20 minutes, like 10+0 or 5+3.",
  );
});

test("game length: (minutes + increment seconds) × 2; classical can't fit in 20 minutes", () => {
  assert.equal(gameMinutes(600, 5), 30);
  assert.equal(gameMinutes(600, 0), 20);
  assert.equal(gameMinutes(180, 2), 10);
  assert.equal(speedFits(base, "rapid"), true);
  assert.equal(speedFits(base, "classical"), false);
  assert.equal(speedFits({ ...base, maxGameMin: 60 }, "classical"), true);
  // With no limit, classical is back, casual only.
  assert.match(lichessTerms({ ...base, maxGameMin: 0 })!, /and classical games casual only\./);
});

test("the sentence follows the settings", () => {
  assert.equal(lichessTerms({ ...base, speeds: ["blitz"], maxGameMin: 0, bots: false }), "On Lichess I take blitz games rated or casual.");
  assert.equal(
    lichessTerms({ ...base, casual: false, speeds: ["blitz", "rapid"], maxGameMin: 0, maxInitialSec: 1800 }),
    "On Lichess I take blitz and rapid games rated only, up to 30 minutes on the clock.",
  );
  assert.match(lichessTerms({ ...base, maxGameMin: 30 })!, /fit in 30 minutes, like 10\+5 or 15\+0\./);
  assert.match(lichessTerms({ ...base, minRating: 1200, maxRating: 2000 })!, /from players rated 1200 to 2000\./);
  // Viewers are people: bots are never mentioned, and with humans off there's nothing to say.
  for (const s of [base, { ...base, bots: false }, { ...base, ratedBots: true }]) assert.doesNotMatch(lichessTerms(s)!, /bot/i);
  assert.equal(lichessTerms({ ...base, humans: false }), null);
  assert.equal(lichessTerms({ ...base, speeds: [] }), null);
  assert.equal(lichessTerms({ ...base, rated: false, casual: false }), null);
});

test("the !challenge game, and both together", () => {
  const q = { open: true, limitSec: 180, incrementSec: 2, rated: false };
  assert.equal(queueTerms(q), "Games from !challenge are 3+2, casual.");
  assert.equal(queueTerms({ ...q, open: false }), null);
  assert.match(challengeTerms(base, true, q)!, /^On Lichess .* Games from !challenge are 3\+2, casual\.$/);
  assert.equal(challengeTerms(base, false, q), "Games from !challenge are 3+2, casual.");
  assert.equal(challengeTerms(base, false, { ...q, open: false }), null);
});
