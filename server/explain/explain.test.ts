import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { evalReplyText, spokenReview, spokenStory, storyText, type Names, type Story } from "./explain";
import { rephraseProblem } from "./fair-play";
import { lossFacts } from "./features";

function after(sans: string): string {
  const c = new Chess();
  for (const m of sans.split(/\s+/).filter(Boolean)) c.move(m);
  return c.fen();
}

function uci(fen: string, sans: string): string[] {
  const c = new Chess(fen);
  return sans
    .split(/\s+/)
    .filter(Boolean)
    .map((m) => {
      const x = c.move(m);
      return `${x.from}${x.to}${x.promotion ?? ""}`;
    });
}

const ITALIAN = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O";
const NAMES: Names = { white: "Trixie", black: "Opponent", trixie: "white" };

/** 7.Ba6?? bxa6, as the explainer sees it once the board has punished it. */
function bishopStory(trixie: boolean, extra: Partial<Story> = {}): Story {
  const facts = lossFacts(after(ITALIAN), "c4a6", uci(after(`${ITALIAN} Ba6`), "bxa6 Bg5"));
  assert.ok(facts);
  return {
    ply: 13,
    mover: "white",
    trixie,
    san: "Ba6",
    numbered: "7.Ba6",
    verdict: "blunder",
    facts,
    allowsMate: false,
    punished: { san: "bxa6", numbered: "7...bxa6", by: "p", at: 1 },
    better: { san: "Nbd2", numbered: "7.Nbd2" },
    ...extra,
  };
}

test("her own punished blunder, in her words", () => {
  const s = spokenStory(bishopStory(true), "c4");
  assert.ok(s);
  assert.equal(s.text, "Ouch. My bishop to a6 was a blunder: nothing guarded my bishop there, and they took it.");
  assert.equal(s.voice, "frustrated");
  assert.equal(s.emotion, "angry");
  assert.deepEqual(s.allow.san, ["Ba6", "bxa6"]);
  assert.ok(s.allow.squares.includes("a6") && s.allow.squares.includes("c4"));
  // Fair play: never the better move live, and the plain line passes the same check as Gemini's.
  assert.ok(!s.text.includes("Nbd2") && !s.facts.join(" ").includes("Nbd2"));
  assert.equal(rephraseProblem(s.text, s.allow), null);
});

test("her opponent's punished blunder", () => {
  const s = spokenStory(bishopStory(false), "c4");
  assert.ok(s);
  assert.equal(s.text, "Oh, yes! Their bishop to a6 was a blunder: nothing guarded the bishop there, so I took it.");
  assert.equal(s.emotion, "happy");
  assert.equal(rephraseProblem(s.text, s.allow), null);
});

test("nothing is said before the punishment, or for a small loss", () => {
  assert.equal(spokenStory(bishopStory(true, { punished: undefined }), "c4"), null);
  const small = lossFacts(after("e4 e5 Nf3 d6"), "f3e5", uci(after("e4 e5 Nf3 d6 Nxe5"), "dxe5 Qh5 Nf6 Qxe5+ Be7"));
  assert.ok(small && small.net === 1);
  assert.equal(spokenStory(bishopStory(true, { facts: small }), "f3"), null);
  assert.equal(spokenStory(bishopStory(true, { facts: null }), "c4"), null);
});

test("the chat version: no better move live, the better move after the game", () => {
  assert.equal(storyText(bishopStory(true), NAMES, "live"), "7.Ba6 by Trixie was a blunder: it left the bishop on a6 hanging, and 7...bxa6 took it.");
  assert.equal(
    storyText(bishopStory(false), { ...NAMES, white: "Magnus", trixie: "black" }, "post"),
    "7.Ba6 by Magnus was a blunder: it left the bishop on a6 hanging, and 7...bxa6 took it. Better was 7.Nbd2.",
  );
});

test("after the game, a bigger chance walked past is the story", () => {
  const story = bishopStory(true, { verdict: "mistake", facts: null, punished: undefined, missed: { gain: 5, won: ["r"], lost: [] } });
  assert.equal(storyText(story, NAMES, "post"), "7.Ba6 by Trixie was a mistake: it missed winning a rook. Better was 7.Nbd2.");
  assert.equal(storyText(story, NAMES, "live"), "7.Ba6 by Trixie was a mistake.");
});

test("a forced mate is only named after the game", () => {
  const story = bishopStory(true, { facts: null, allowsMate: true, punished: undefined });
  assert.equal(storyText(story, NAMES, "live"), "7.Ba6 by Trixie was a blunder.");
  assert.equal(storyText(story, NAMES, "post"), "7.Ba6 by Trixie was a blunder: it allowed a forced mate. Better was 7.Nbd2.");
});

test("the !eval reply", () => {
  assert.equal(
    evalReplyText({ mode: "live", white: { cp: 30 }, at: "at Trixie's last turn (move 7)", material: "material is level" }),
    "Stockfish at Trixie's last turn (move 7): +0.3, about level. Material is level.",
  );
  // Live, a forced mate has no count: that would point the way.
  const mate = evalReplyText({ mode: "live", white: { mate: 3 }, at: "at Trixie's last turn (move 30)", material: "White is up a rook" });
  assert.equal(mate, "Stockfish at Trixie's last turn (move 30): White is winning. White is up a rook.");
  assert.ok(!mate.includes("#"));
  assert.equal(
    evalReplyText({ mode: "post", white: { mate: 3 }, at: "on the final position", material: "White is up a rook", swing: "30.Qh5 by Trixie was a blunder." }),
    "Stockfish on the final position: #3, White is winning. White is up a rook. Biggest swing: 30.Qh5 by Trixie was a blunder.",
  );
});

test("the after-game review: her worst move and what was better, and her opponent's slip", () => {
  const theirs: Story = { ...bishopStory(false), ply: 34, mover: "black", san: "Rac8", numbered: "17...Rac8", facts: null, punished: undefined, missed: { gain: 3, won: ["b"], lost: [] } };
  const r = spokenReview({ result: "loss", mine: bishopStory(true), theirs, seed: 0 });
  assert.equal(
    r.text,
    "Okay, let's review that one. My worst move was bishop to a6: it left my bishop on a6 hanging. Knight to d2 was better. Their biggest slip was rook to c8: it missed winning a bishop.",
  );
  assert.equal(r.emotion, "thinking");
  assert.ok(r.facts.some((f) => f.includes("Better was Nbd2")));
  assert.deepEqual(r.allow.san, ["Ba6", "Nbd2", "Rac8"]);
  // The plain review passes the same check as Gemini's version of it.
  assert.equal(rephraseProblem(r.text, r.allow), null);
});

test("the after-game review of a clean game", () => {
  assert.equal(spokenReview({ result: "win", mine: null, theirs: null, seed: 1 }).text, "Let's look back at that one! No real mistakes from either of us. Clean game!");
  const r = spokenReview({ result: "draw", mine: null, theirs: bishopStory(false), seed: 0 });
  assert.equal(r.text, "Quick review of that draw. I didn't make a single real mistake. Their biggest slip was bishop to a6: it left their bishop on a6 hanging.");
});

test("a human reason for a slip with no material lost: after the game only", () => {
  const slip = bishopStory(true, { san: "g4", numbered: "12.g4", verdict: "mistake", facts: null, punished: undefined, positional: { kind: "king", file: "g" } });
  assert.equal(storyText(slip, NAMES, "live"), "12.g4 by Trixie was a mistake.", "live: nothing about the board");
  assert.equal(storyText(slip, NAMES, "post"), "12.g4 by Trixie was a mistake: it weakened White's king, opening the g-file. Better was 7.Nbd2.");
  const r = spokenReview({ result: "win", mine: slip, theirs: null, seed: 0 });
  assert.equal(
    r.text,
    "Quick review of that win! My worst move was pawn to g4: it weakened my king, opening the g-file. Knight to d2 was better. And my opponent played it clean, respect.",
  );
  assert.equal(rephraseProblem(r.text, r.allow), null);
  const theirs = spokenReview({ result: "loss", mine: null, theirs: { ...slip, trixie: false, positional: { kind: "passed", square: "d5" } }, seed: 0 });
  assert.match(theirs.text, /Their biggest slip was pawn to g4: it gave me a passed pawn on d5\./);
  assert.equal(rephraseProblem(theirs.text, theirs.allow), null);
});
