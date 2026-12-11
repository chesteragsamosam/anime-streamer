import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Chess } from "chess.js";
import { appendReviewPgn, pgnResult, reviewPgn, type ReviewedGame } from "./review-pgn";

const START = new Chess().fen();
const ITALIAN = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6", "O-O", "O-O"];

function game(over: Partial<ReviewedGame> = {}): ReviewedGame {
  return {
    id: "abcd1234",
    endedAt: new Date(2026, 11, 12, 20, 5).getTime(),
    white: { name: "Trixie_Tal", rating: 1850 },
    black: { name: "Pawn_Storm", rating: 1712, title: "FM" },
    status: "resign",
    winner: "black",
    start: START,
    san: [...ITALIAN, "Ba6", "bxa6", "Bg5"],
    rated: false,
    speed: "blitz",
    clockLimit: { initialMs: 180_000, incrementMs: 2_000 },
    opening: { eco: "C54", name: "Italian Game: Classical Variation, Giuoco Pianissimo" },
    marks: [{ ply: 13, verdict: "blunder", better: "Nbd2" }],
    comments: [
      { ply: 0, text: "Time to learn from that game. Let's go from the start." },
      { ply: 13, text: "[sad] Move 7, my bishop to a6: a blunder." },
      { ply: 13, text: "It left my bishop on a6 hanging. Knight to d2 was better." },
      { ply: 15, text: "And that's the review. Lesson {learned}!" },
    ],
    ...over,
  };
}

test("headers: who, where, when, the clock and the opening", () => {
  const pgn = reviewPgn(game());
  for (const line of [
    '[Event "Casual blitz game"]',
    '[Site "https://lichess.org/abcd1234"]',
    '[Date "2026.12.12"]',
    '[White "Trixie_Tal"]',
    '[Black "Pawn_Storm"]',
    '[Result "0-1"]',
    '[BlackTitle "FM"]',
    '[WhiteElo "1850"]',
    '[TimeControl "180+2"]',
    '[ECO "C54"]',
    '[Termination "Resign"]',
    '[Annotator "Trixie"]',
  ])
    assert.ok(pgn.includes(line), line);
  assert.ok(!pgn.includes("[FEN"), "the normal start needs no FEN");
});

test("her lines sit after their moves, the mistake is marked with the better move as a variation, and it loads", () => {
  const pgn = reviewPgn(game());
  const moves = pgn.split("\n\n")[1]!.replace(/\n/g, " ").trim();
  assert.match(moves, /^\{ Time to learn from that game\. Let's go from the start\. \} 1\. e4 e5/);
  assert.match(moves, /7\. Ba6 \$4 \{ Move 7, my bishop to a6: a blunder\. It left my bishop on a6 hanging\. Knight to d2 was better\. \} \(7\. Nbd2\) 7\.\.\. bxa6 8\. Bg5/);
  assert.match(moves, /\{ And that's the review\. Lesson learned! \} 0-1$/, "no audio tags, no braces inside a comment");
  for (const line of pgn.split("\n")) assert.ok(line.length < 80, `too long: ${line}`);

  const chess = new Chess();
  chess.loadPgn(pgn);
  assert.equal(chess.history().length, 15);
  const said = chess.getComments().map((c) => c.comment);
  assert.ok(said.some((c) => c.includes("Knight to d2 was better")));
  assert.equal(chess.getHeaders().Result, "0-1");
});

test("a custom start and Black moving first", () => {
  const fen = "4k3/8/8/8/8/8/4P3/4K2R b K - 0 30";
  const pgn = reviewPgn(game({ start: fen, san: ["Kd7", "O-O", "Ke6"], marks: [], comments: [{ ply: 1, text: "Hmm." }], winner: undefined, status: "draw" }));
  assert.ok(pgn.includes('[SetUp "1"]') && pgn.includes(`[FEN "${fen}"]`));
  assert.match(pgn, /30\.\.\. Kd7 \{ Hmm\. \} 31\. O-O Ke6 1\/2-1\/2/);
  const chess = new Chess();
  chess.loadPgn(pgn);
  assert.equal(chess.history().length, 3);
});

test("results", () => {
  assert.equal(pgnResult({ status: "mate", winner: "white" }), "1-0");
  assert.equal(pgnResult({ status: "stalemate" }), "1/2-1/2");
  assert.equal(pgnResult({ status: "outoftime" }), "1/2-1/2", "flagged with nothing to mate: a draw");
  assert.equal(pgnResult({ status: "aborted" }), "*");
});

test("every game goes into one file, one after another", () => {
  const dir = mkdtempSync(join(tmpdir(), "trixie-pgn-"));
  try {
    const path = join(dir, "sub", "reviews.pgn");
    appendReviewPgn(game(), path);
    appendReviewPgn(game({ id: "efgh5678", winner: "white", status: "mate" }), path);
    const text = readFileSync(path, "utf8");
    assert.equal(text.match(/\[Event /g)?.length, 2);
    assert.ok(text.includes("lichess.org/efgh5678"));
    assert.match(text, /0-1\n\n\[Event /, "a blank line between games");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
