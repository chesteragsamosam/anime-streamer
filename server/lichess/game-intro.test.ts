import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE, fillLine, isTemplateLine, lineClip } from "../../shared/dialogue";
import type { GameView } from "../../shared/types";
import { GameIntro, OPENING_UNTIL_PLY, REMATCH_MEMORY_GAP_MS, SCOUT_WAIT_MS, spokenOpening } from "./game-intro";

function game(over: Partial<GameView> = {}): GameView {
  return {
    id: "g1",
    fen: "startpos",
    trixieColor: "white",
    white: { name: "Trixie" },
    black: { name: "Pawn_Storm" },
    turn: "white",
    moves: [],
    status: "started",
    clockAt: 0,
    ...over,
  };
}

const plies = (n: number) => Array(n).fill("e4");

function setup() {
  let now = 0;
  let quiet = true;
  let accept = true;
  const said: string[] = [];
  const intro = new GameIntro({
    quiet: () => quiet,
    say: (l) => (accept ? (said.push(l.text), true) : false),
    now: () => now,
    random: () => 0,
  });
  return {
    intro,
    said,
    at: (ms: number) => (now = ms),
    setQuiet: (q: boolean) => (quiet = q),
    setAccept: (a: boolean) => (accept = a),
  };
}

test("every start-of-game line is a template with one slot, and fills in cleanly", () => {
  const lines = DIALOGUE.filter((l) => l.cooldownGroup === "game_intro");
  assert.equal(lines.length, 28);
  for (const l of lines) {
    assert.ok(isTemplateLine(l), l.id);
    const filled = fillLine(l, { opponent: "PawnStorm", opening: "Caro-Kann Defense" })!;
    assert.ok(!/[{}]/.test(filled.text), `${l.id}: ${filled.text}`);
  }
  const greet = DIALOGUE.find((l) => l.id === "greet_001")!;
  assert.equal(fillLine(greet, {}), null, "missing name: nothing to say");
  assert.equal(fillLine(greet, { opponent: "  Ana \n Plays " })!.text.startsWith("Ana Plays!"), true);
  const plain = DIALOGUE.find((l) => !isTemplateLine(l))!;
  assert.equal(fillLine(plain, {}), plain);
});

test("templated lines never count as voiced ahead of time", () => {
  const greet = DIALOGUE.find((l) => l.id === "greet_001")!;
  const clip = { lineId: "greet_001", script: "[excited] PawnStorm! Welcome…", voiceId: "v", modelId: "m" };
  assert.equal(lineClip(greet, [clip], "v"), undefined);
});

test("she greets a stranger by their spoken name once the lookup is in (or after a short wait)", () => {
  const t = setup();
  assert.equal(t.intro.tick(game()), null, "waits for who they are");
  t.at(SCOUT_WAIT_MS);
  assert.ok(t.intro.tick(game()));
  assert.deepEqual(t.said, ["Pawn Storm! Welcome to the board. I hope you're ready, because I definitely am."]);
  assert.equal(t.intro.tick(game({ moves: plies(2) })), null, "once per game");
});

test("an old opponent gets a welcome back; the Lichess computer its own greeting, right away", () => {
  const t = setup();
  t.intro.tick(game({ opponentInfo: { vsTrixie: { wins: 1, draws: 0, losses: 2 } } }));
  assert.match(t.said[0], /Pawn Storm is back/);
  t.intro.tick(game({ id: "g2", black: { name: "Stockfish level 3" } }));
  assert.match(t.said[1], /^Stockfish level 3!/);
  const first = setup();
  first.intro.tick(game({ opponentInfo: { vsTrixie: { wins: 0, draws: 0, losses: 0 } } }));
  assert.match(first.said[0], /^Pawn Storm! Welcome/, "never played: a stranger");
});

test("then names the opening (its family) after a few moves, once", () => {
  const t = setup();
  const opening = { eco: "B12", name: "Caro-Kann Defense: Advance Variation, Short Variation" };
  t.intro.tick(game({ black: { name: "Stockfish level 2" }, opening }));
  assert.equal(t.intro.tick(game({ black: { name: "Stockfish level 2" }, opening, moves: plies(4) })), null, "too early");
  t.intro.tick(game({ black: { name: "Stockfish level 2" }, opening, moves: plies(6) }));
  assert.equal(t.said[1], "So it's the Caro-Kann Defense. Interesting choice. Let's see where it goes.");
  assert.equal(t.intro.tick(game({ black: { name: "Stockfish level 2" }, opening, moves: plies(8) })), null);
  assert.equal(spokenOpening("Queen's Pawn Game"), "Queen's Pawn Game");
});

test("waits while she's talking, retries when a line wasn't taken, and lets it go when it's too late", () => {
  const t = setup();
  const ai = { name: "Stockfish level 1" };
  t.setQuiet(false);
  assert.equal(t.intro.tick(game({ black: ai })), null);
  t.setQuiet(true);
  t.setAccept(false);
  assert.equal(t.intro.tick(game({ black: ai })), null);
  t.setAccept(true);
  assert.ok(t.intro.tick(game({ black: ai })));
  // Picked up mid-game (a restart): no greeting, no opening.
  const late = setup();
  const opening = { eco: "C50", name: "Italian Game" };
  assert.equal(late.intro.tick(game({ id: "g9", black: ai, opening, moves: plies(OPENING_UNTIL_PLY + 1) })), null);
  assert.deepEqual(late.said, []);
});

test("her favorite openings are left to their own lines", () => {
  const t = setup();
  const ai = { name: "Stockfish level 1" };
  const opening = { eco: "B21", name: "Sicilian Defense: Smith-Morra Gambit" };
  t.intro.tick(game({ black: ai }));
  assert.equal(t.intro.tick(game({ black: ai, opening, moves: plies(6) })), null);
  assert.equal(t.said.length, 1);
});

test("verified rematch banter replaces one greeting and falls back during the cooldown", () => {
  let now = 0;
  const delivered: Array<[string, boolean | undefined]> = [];
  const intro = new GameIntro({
    quiet: () => true,
    say: (line, verified) => (delivered.push([line.text, verified]), true),
    now: () => now,
    random: () => 0,
  });
  const opponentInfo = { vsTrixie: { wins: 0, losses: 1, draws: 0 }, lastVsTrixie: "lost_on_time" as const };
  const a = game({ opponentInfo });
  assert.ok(intro.tick(a));
  assert.equal(intro.tick(a), null);
  assert.match(delivered[0][0], /^Pawn Storm! You flagged me last time/);
  assert.equal(delivered[0][1], true, "send as written even in brain mode");

  assert.ok(intro.tick(game({ id: "g2", opponentInfo })));
  assert.doesNotMatch(delivered[1][0], /flagged me/);
  assert.equal(delivered[1][1], false);
  now = REMATCH_MEMORY_GAP_MS;
  assert.ok(intro.tick(game({ id: "g3", opponentInfo })));
  assert.equal(delivered[2][1], true);
});
