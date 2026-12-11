import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { evalReplyText, reviewSteps, spokenStory, storyText, type Names, type ReviewInput, type Story } from "./explain";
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

/** 7...h6, a slip by her opponent with no material lost (a human reason instead). */
function pawnSlip(): Story {
  return {
    ply: 14,
    mover: "black",
    trixie: false,
    san: "h6",
    numbered: "7...h6",
    verdict: "mistake",
    facts: null,
    allowsMate: false,
    better: { san: "Be6", numbered: "7...Be6" },
    positional: { kind: "king", file: "h" },
  };
}

function reviewOf(result: ReviewInput["result"], moments: ReviewInput["moments"], seed = 0): ReviewInput {
  return { gameId: "g1", result, names: NAMES, finalFen: after(`${ITALIAN} Nbd2 h6`), finalLastMove: "h7h6", seed, moments };
}

test("the after-game review goes through every important moment on the board, from the start", () => {
  const steps = reviewSteps(
    reviewOf("loss", [
      { story: bishopStory(true), fenBefore: after(ITALIAN), played: "c4a6", better: "b1d2" },
      { story: pawnSlip(), fenBefore: after(`${ITALIAN} Nbd2`), played: "h7h6", better: "c8e6" },
    ]),
  );
  assert.deepEqual(
    steps.map((s) => s.spoken.text),
    [
      "Okay, let's review that one. I found two moments worth a look. Let's go from the start.",
      "Move 7, my bishop to a6. A blunder: it left my bishop on a6 hanging. Knight to d2 was better.",
      "Move 7, their pawn to h6. A mistake: it weakened their king, opening the h-file. Bishop to e6 was better.",
      "And that's the review. Lesson learned!",
    ],
  );
  // First and last: the final position, nothing drawn on it.
  for (const s of [steps[0], steps[3]]) {
    assert.equal(s.board.fen, after(`${ITALIAN} Nbd2 h6`));
    assert.equal(s.board.lastMove, "h7h6");
    assert.equal(s.board.arrows.length + s.board.marks.length, 0);
  }
  // Each moment: the position before the move, the move in red, the better one in green, the square that mattered.
  assert.deepEqual(steps[1].board, {
    gameId: "g1",
    fen: after(ITALIAN),
    arrows: [
      { from: "c4", to: "a6", color: "red" },
      { from: "b1", to: "d2", color: "green" },
    ],
    marks: ["a6"],
    title: "Review · 7.Ba6?? · Trixie · 1 of 2",
  });
  assert.deepEqual(steps[2].board.marks, ["g8"], "her opponent's king, which the move weakened");
  assert.equal(steps[2].board.title, "Review · 7...h6? · Opponent · 2 of 2");
  assert.equal(steps[1].spoken.emotion, "thinking");
  assert.ok(steps[1].spoken.facts.some((f) => f.includes("Better was Nbd2")));
  assert.ok(steps[2].spoken.facts.some((f) => f.includes("weakened their king")));
  // The plain lines pass the same check as Gemini's versions of them.
  for (const s of steps) assert.equal(rephraseProblem(s.spoken.text, s.spoken.allow), null, s.spoken.text);
});

test("the after-game review of a clean game: one line on the final position", () => {
  const steps = reviewSteps(reviewOf("win", [], 1));
  assert.equal(steps.length, 1);
  assert.equal(steps[0].spoken.text, "Let's look back at that one! No real mistakes from either of us. Clean game!");
  assert.equal(steps[0].board.title, "Review · clean game");
  const one = reviewSteps(reviewOf("draw", [{ story: bishopStory(false), fenBefore: after(ITALIAN), played: "c4a6" }]));
  assert.equal(one[0].spoken.text, "Quick review of that draw. I found one moment worth a look. Let's go from the start.");
  assert.equal(one[1].spoken.text, "Move 7, their bishop to a6. A blunder: it left their bishop on a6 hanging. Knight to d2 was better.");
  assert.deepEqual(one[1].board.arrows, [{ from: "c4", to: "a6", color: "red" }], "no better move known: no green arrow");
});

test("a human reason for a slip with no material lost: after the game only", () => {
  const slip = bishopStory(true, { san: "g4", numbered: "12.g4", verdict: "mistake", facts: null, punished: undefined, positional: { kind: "king", file: "g" } });
  assert.equal(storyText(slip, NAMES, "live"), "12.g4 by Trixie was a mistake.", "live: nothing about the board");
  assert.equal(storyText(slip, NAMES, "post"), "12.g4 by Trixie was a mistake: it weakened White's king, opening the g-file. Better was 7.Nbd2.");
  const [, step] = reviewSteps(reviewOf("win", [{ story: slip, fenBefore: after(ITALIAN), played: "g2g4", better: "b1d2" }]));
  assert.equal(step.spoken.text, "Move 7, my pawn to g4. A mistake: it weakened my king, opening the g-file. Knight to d2 was better.");
  assert.deepEqual(step.board.marks, ["g1"], "her king");
  assert.equal(rephraseProblem(step.spoken.text, step.spoken.allow), null);
  const [, theirs] = reviewSteps(reviewOf("loss", [{ story: { ...slip, trixie: false, positional: { kind: "passed", square: "d5" } }, fenBefore: after(ITALIAN), played: "g2g4" }]));
  assert.match(theirs.spoken.text, /their pawn to g4\. A mistake: it gave me a passed pawn on d5\./);
  assert.deepEqual(theirs.board.marks, ["d5"]);
  assert.equal(rephraseProblem(theirs.spoken.text, theirs.spoken.allow), null);
});
