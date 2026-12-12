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

test("after the punishment she says where the material stands, when it's a real mix", () => {
  // Trixie is Black here; say the trades left her with a queen against a rook.
  const s = spokenStory(bishopStory(false), "c4", "4k2q/8/8/8/8/8/8/R3K3 w - - 0 1");
  assert.ok(s);
  assert.equal(s.text, "Oh, yes! Their bishop to a6 was a blunder: nothing guarded the bishop there, so I took it. Now I have a queen for a rook.");
  assert.ok(s.facts.some((f) => f.includes("I have a queen for a rook")), "a rewording keeps it");
  assert.equal(rephraseProblem(s.text, s.allow), null);
  // Her own blunder: from her side, down material.
  const own = spokenStory(bishopStory(true), "c4", "4k2q/8/8/8/8/8/8/R3K3 w - - 0 1");
  assert.match(own?.text ?? "", /Now I'm down material: my queen for their rook\.$/);
  // Just a piece up (what the cost already said): nothing more.
  const plain = spokenStory(bishopStory(false), "c4", after(`${ITALIAN} Ba6 bxa6`));
  assert.equal(plain?.text, "Oh, yes! Their bishop to a6 was a blunder: nothing guarded the bishop there, so I took it.");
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

/** The game the review tests go through: 7.Ba6?? bxa6 8.Nbd2 h6 9.Nc4. */
const GAME = `${ITALIAN} Ba6 bxa6 Nbd2 h6 Nc4`;

/** 8...h6, a slip by her opponent with no material lost (a human reason instead). */
function pawnSlip(): Story {
  return {
    ply: 16,
    mover: "black",
    trixie: false,
    san: "h6",
    numbered: "8...h6",
    verdict: "mistake",
    facts: null,
    allowsMate: false,
    better: { san: "Be6", numbered: "8...Be6" },
    positional: { kind: "king", file: "h" },
  };
}

function reviewOf(result: ReviewInput["result"], moments: ReviewInput["moments"], seed = 0, game = GAME): ReviewInput {
  return { gameId: "g1", result, names: NAMES, start: after(""), moves: uci(after(""), game), seed, moments };
}

const BISHOP_MOMENT = { story: bishopStory(true), line: ["b7a6", "c1g5"], score: { cp: -470 }, better: "b1d2" };
const PAWN_MOMENT = { story: pawnSlip(), line: ["d2c4"], score: { cp: 120 }, better: "c8e6" };

test("the after-game review goes through the game from the start, stopping at every important moment", () => {
  const steps = reviewSteps(reviewOf("loss", [BISHOP_MOMENT, PAWN_MOMENT]));
  assert.deepEqual(
    steps.map((s) => s.spoken?.text ?? `(board: ${s.board.title}, ${s.board.frames.length - 1} moves)`),
    [
      "Okay, let's review that one. I found two moments worth a look. Let's go from the start.",
      "(board: Review · to move 7, 12 moves)",
      "Move 7, my bishop to a6: a blunder. After bishop to a6, pawnie takes a6, bishop to g5, Black is now winning, up a piece.",
      "(board: Review · 7.Ba6?? · Trixie · 1 of 2, 3 moves)",
      "It left my bishop on a6 hanging. Knight to d2 was better.",
      "(board: Review · to move 8, 3 moves)",
      "Move 8, their pawnie to h6: a mistake. After pawnie to h6, knight to c4, White is now slightly better.",
      "(board: Review · 8...h6? · Opponent · 2 of 2, 2 moves)",
      "It weakened their king, opening the h-file. Bishop to e6 was better.",
      "(board: Review · to the end, 2 moves)",
      "And that's the review. Lesson learned!",
    ],
  );
  const [intro, walk, line, back, why] = steps;
  // From the starting position, one move at a time.
  assert.equal(intro.board.frames[0].fen, after(""));
  assert.deepEqual(
    walk.board.frames.map((f) => f.fen),
    Array.from({ length: 13 }, (_, k) => after(ITALIAN.split(" ").slice(0, k).join(" "))),
  );
  assert.equal(walk.board.frames[12].lastMove, "e8g8", "the last move before the moment highlighted");
  assert.ok(walk.board.gapMs >= 280 && walk.board.gapMs <= 600);
  // Stockfish's line, each move sliding as she names it.
  assert.deepEqual(line.board.frames[0].arrows, [{ from: "c4", to: "a6", color: "red" }]);
  assert.deepEqual(
    line.board.frames.slice(1).map((f) => [f.lastMove, f.cue]),
    [
      ["c4a6", "after bishop to a6"],
      ["b7a6", "pawnie takes a6"],
      ["c1g5", "bishop to g5"],
    ],
  );
  // Back the same way, to the moment.
  assert.deepEqual(back.board.frames.map((f) => f.fen), [...line.board.frames].reverse().map((f) => f.fen));
  // Why, with the better move in green and the square that mattered ringed.
  assert.deepEqual(why.board.frames, [{ fen: after(ITALIAN), lastMove: "e8g8", arrows: [{ from: "c4", to: "a6", color: "red" }, { from: "b1", to: "d2", color: "green" }], marks: ["a6"] }]);
  assert.deepEqual(steps[8].board.frames[0].marks, ["g8"], "her opponent's king, which the move weakened");
  // The end: the final position.
  assert.equal(steps[10].board.frames[0].fen, after(GAME));
  // The plain lines pass the same check as Gemini's versions of them.
  for (const s of steps) if (s.spoken) assert.equal(rephraseProblem(s.spoken.text, s.spoken.allow), null, s.spoken.text);
});

test("the after-game review of a clean game: one line on the final position", () => {
  const steps = reviewSteps(reviewOf("win", [], 1));
  assert.equal(steps.length, 1);
  assert.equal(steps[0].spoken?.text, "Let's look back at that one! No real mistakes from either of us. Clean game!");
  assert.equal(steps[0].board.frames[0].fen, after(GAME));
});

test("Stockfish's line in the review: to the mate when it's close, and no green arrow without a better move", () => {
  const mate = "f3 e5 g4";
  const story: Story = { ply: 3, mover: "white", trixie: true, san: "g4", numbered: "2.g4", verdict: "blunder", facts: null, allowsMate: true };
  const steps = reviewSteps(reviewOf("loss", [{ story, line: ["d8h4"], score: { mate: -1 } }], 0, `${mate} Qh4#`));
  const line = steps.find((s) => s.board.frames.some((f) => f.cue));
  assert.equal(line?.spoken?.text, "Move 2, my pawnie to g4: a blunder. After pawnie to g4, queen to h4, and that's checkmate.");
  const why = steps.find((s) => s.spoken?.text.startsWith("It allowed"));
  assert.equal(why?.spoken?.text, "It allowed a forced mate.");
  assert.deepEqual(why?.board.frames[0].arrows, [{ from: "g2", to: "g4", color: "red" }]);
  assert.deepEqual(why?.board.frames[0].marks, ["e1"], "her king");
});

test("a human reason for a slip with no material lost: after the game only", () => {
  const slip = bishopStory(true, { san: "g4", numbered: "12.g4", verdict: "mistake", facts: null, punished: undefined, positional: { kind: "king", file: "g" } });
  assert.equal(storyText(slip, NAMES, "live"), "12.g4 by Trixie was a mistake.", "live: nothing about the board");
  assert.equal(storyText(slip, NAMES, "post"), "12.g4 by Trixie was a mistake: it weakened White's king, opening the g-file. Better was 7.Nbd2.");
  const why = (moment: ReviewInput["moments"][number]) => reviewSteps(reviewOf("win", [moment])).find((x) => x.board.frames[0].arrows.length > 1 || x.board.frames[0].marks.length);
  const mine = why({ story: { ...slip, ply: 13, numbered: "7.g4" }, line: [], score: { cp: -120 }, better: "b1d2" });
  assert.equal(mine?.spoken?.text, "It weakened my king, opening the g-file. Knight to d2 was better.");
  assert.deepEqual(mine?.board.frames[0].marks, ["g1"], "her king");
  assert.equal(rephraseProblem(mine!.spoken!.text, mine!.spoken!.allow), null);
  const theirs = why({ story: { ...pawnSlip(), positional: { kind: "passed", square: "d5" } }, line: [], score: { cp: 120 } });
  assert.match(theirs?.spoken?.text ?? "", /^It gave me a passed pawnie on d5\. Bishop to e6 was better\.$/);
  assert.deepEqual(theirs?.board.frames[0].marks, ["d5"]);
  assert.equal(rephraseProblem(theirs!.spoken!.text, theirs!.spoken!.allow), null);
});
