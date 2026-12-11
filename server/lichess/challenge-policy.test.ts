import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChallengeSettings } from "../../shared/types";
import { admitGame, decideChallenge, describeChallenge, formatClock, isValidChallengeLimit, type ChallengeContext } from "./challenge-policy";
import type { Challenge } from "./types";

const settings: ChallengeSettings = {
  speeds: ["blitz", "rapid"],
  minInitialSec: 0,
  maxInitialSec: 10_800,
  minIncrementSec: 0,
  maxIncrementSec: 180,
  maxGameMin: 0,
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

const ctx: ChallengeContext = { open: true, busy: false, engineReady: true };

const challenge = (over: Partial<Challenge> = {}): Challenge => ({
  id: "abc",
  status: "created",
  challenger: { id: "fan", name: "Fan", rating: 1500 },
  destUser: { id: "trixie_tal", name: "Trixie_Tal" },
  variant: { key: "standard" },
  rated: false,
  speed: "blitz",
  timeControl: { type: "clock", limit: 180, increment: 2 },
  color: "random",
  ...over,
});

const reason = (c: Challenge, s: Partial<ChallengeSettings> = {}, x: Partial<ChallengeContext> = {}) => {
  const d = decideChallenge(c, { ...settings, ...s }, { ...ctx, ...x });
  return d.accept ? "accept" : d.reason;
};

test("accepts a standard blitz challenge", () => {
  assert.equal(reason(challenge()), "accept");
});

test("declines with 'later' when closed, busy or without an engine", () => {
  assert.equal(reason(challenge(), {}, { open: false }), "later");
  assert.equal(reason(challenge(), {}, { busy: true }), "later");
  assert.equal(reason(challenge(), {}, { engineReady: false }), "later");
});

test("block list wins over everything, case-insensitively", () => {
  assert.equal(reason(challenge({ challenger: { id: "Fan", name: "Fan" } }), { blocked: ["fan"] }), "generic");
});

test("humans and bots switches", () => {
  const bot = challenge({ challenger: { id: "otherbot", name: "OtherBot", title: "BOT", rating: 2000 } });
  assert.equal(reason(bot, { bots: false }), "noBot");
  assert.equal(reason(bot, { humans: false }), "accept");
  assert.equal(reason(challenge(), { humans: false }), "onlyBot");
});

test("variants: standard only, custom positions when allowed", () => {
  assert.equal(reason(challenge({ variant: { key: "chess960" } })), "standard");
  assert.equal(reason(challenge({ variant: { key: "fromPosition" } })), "standard");
  assert.equal(reason(challenge({ variant: { key: "fromPosition" } }), { fromPosition: true }), "accept");
  assert.equal(reason(challenge({ variant: { key: "atomic" } }), { fromPosition: true }), "variant");
});

test("declines non-clock games", () => {
  assert.equal(reason(challenge({ speed: "correspondence", timeControl: { type: "correspondence", daysPerTurn: 2 } })), "timeControl");
  assert.equal(reason(challenge({ timeControl: { type: "unlimited" } })), "timeControl");
});

test("speeds: too fast / too slow, UltraBullet never", () => {
  assert.equal(reason(challenge({ speed: "bullet" })), "tooFast");
  assert.equal(reason(challenge({ speed: "ultraBullet" })), "tooFast");
  assert.equal(reason(challenge({ speed: "classical" })), "tooSlow");
  assert.equal(reason(challenge({ speed: "bullet" }), { speeds: ["bullet"] }), "accept");
});

test("starting time and increment ranges", () => {
  assert.equal(reason(challenge(), { minInitialSec: 300 }), "tooFast");
  assert.equal(reason(challenge(), { maxInitialSec: 120 }), "tooSlow");
  assert.equal(reason(challenge(), { minIncrementSec: 3 }), "timeControl");
  assert.equal(reason(challenge(), { maxIncrementSec: 1 }), "timeControl");
  assert.equal(reason(challenge(), { minInitialSec: 180, maxInitialSec: 180, minIncrementSec: 2, maxIncrementSec: 2 }), "accept");
});

test("rated / casual switches", () => {
  assert.equal(reason(challenge({ rated: true }), { rated: false }), "casual");
  assert.equal(reason(challenge({ rated: false }), { casual: false }), "rated");
});

test("rating range and provisional ratings", () => {
  assert.equal(reason(challenge(), { minRating: 1600 }), "generic");
  assert.equal(reason(challenge(), { maxRating: 1400 }), "generic");
  assert.equal(reason(challenge(), { minRating: 1500, maxRating: 1500 }), "accept");
  const prov = challenge({ challenger: { id: "new", name: "New", rating: 1500, provisional: true } });
  assert.equal(reason(prov, { provisional: false }), "generic");
  // No rating at all (e.g. anonymous) isn't filtered by the range.
  assert.equal(reason(challenge({ challenger: { id: "anon", name: "Anon" } }), { minRating: 1000 }), "accept");
});

test("rematches switch", () => {
  assert.equal(reason(challenge({ rematchOf: "game1234" }), { rematches: false }), "generic");
  assert.equal(reason(challenge({ rematchOf: "game1234" })), "accept");
});

test("formatClock and describeChallenge", () => {
  assert.equal(formatClock(180, 2), "3+2");
  assert.equal(formatClock(30, 0), "½+0");
  assert.equal(formatClock(90, 1), "1½+1");
  assert.equal(describeChallenge(challenge({ rated: true })), "rated blitz 3+2");
});

test("isValidChallengeLimit follows Lichess's list", () => {
  for (const ok of [0, 15, 30, 45, 60, 90, 120, 180, 600, 10_800]) assert.ok(isValidChallengeLimit(ok), String(ok));
  for (const bad of [10, 75, 100, 150, 10_860, -60, 1.5]) assert.ok(!isValidChallengeLimit(bad), String(bad));
});

test("rated only in the rated speeds: classical rated asks for a casual challenge instead", () => {
  const classical = { speed: "classical" as const, timeControl: { type: "clock" as const, limit: 1800, increment: 0 } };
  const all = { speeds: ["bullet", "blitz", "rapid", "classical"] as ChallengeSettings["speeds"] };
  assert.equal(reason(challenge({ ...classical, rated: true }), all), "casual");
  assert.equal(reason(challenge({ ...classical, rated: false }), all), "accept");
  assert.equal(reason(challenge({ rated: true })), "accept");
  assert.equal(reason(challenge({ speed: "bullet", rated: true, timeControl: { type: "clock", limit: 60, increment: 0 } }), { speeds: ["bullet"] }), "accept");
});

test("bots: casual games yes, rated games no (unless switched on)", () => {
  const bot = { challenger: { id: "somebot", name: "SomeBot", title: "BOT", rating: 2200 } };
  assert.equal(reason(challenge({ ...bot, rated: false })), "accept");
  assert.equal(reason(challenge({ ...bot, rated: true })), "casual");
  assert.equal(reason(challenge({ ...bot, rated: true }), { ratedBots: true }), "accept");
});

test("a 20-minute game limit: (minutes + increment seconds) × 2 players", () => {
  const tc = (limit: number, increment: number, speed: Challenge["speed"] = "rapid") => challenge({ speed, timeControl: { type: "clock", limit, increment } });
  const cap = { maxGameMin: 20 };
  assert.equal(reason(tc(600, 0), cap), "accept"); // 10+0 → 20 min
  assert.equal(reason(tc(300, 3, "blitz"), cap), "accept"); // 5+3 → 16 min
  assert.equal(reason(tc(180, 2, "blitz"), cap), "accept"); // 3+2 → 10 min
  assert.equal(reason(tc(600, 5), cap), "tooSlow"); // 10+5 → 30 min
  assert.equal(reason(tc(600, 1), cap), "tooSlow"); // 10+1 → 22 min
  assert.equal(reason(tc(600, 5), { maxGameMin: 0 }), "accept"); // no limit
});

test("admitGame: one game at a time", () => {
  assert.equal(admitGame("a", []), "play");
  assert.equal(admitGame("b", [{ id: "a", finished: true }]), "play");
  assert.equal(admitGame("b", [{ id: "a", finished: false }]), "refuse");
  // Lichess repeats gameStart (and resumed games after a reconnect): not a second game.
  assert.equal(admitGame("a", [{ id: "a", finished: false }]), "known");
});

test("busy: a challenge she'd take can wait in line; one she'd never take keeps its real reason", () => {
  const busy = { ...ctx, busy: true };
  assert.deepEqual(decideChallenge(challenge(), settings, busy), { accept: false, reason: "later", why: "already playing a game", onlyBusy: true });
  const r = decideChallenge(challenge({ speed: "correspondence" } as never), settings, busy);
  assert.equal(r.accept, false);
  assert.equal("onlyBusy" in r, false);
});
