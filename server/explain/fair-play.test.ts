import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView } from "../../shared/types";
import { fairPlayCheck, liveMoveProblem, moverOf, rephraseProblem, settledPosition } from "./fair-play";

test("who moved", () => {
  assert.equal(moverOf(1, "white"), "white");
  assert.equal(moverOf(2, "white"), "black");
  assert.equal(moverOf(1, "black"), "black");
  assert.equal(moverOf(2, "black"), "white");
});

test("the live score is for the position Trixie last moved in, like the eval bar", () => {
  // Trixie white: after her 1st move (ply 1) and the reply (ply 2), it's the start; after ply 3, position 2.
  assert.equal(settledPosition(0, "white", "white"), null);
  assert.equal(settledPosition(1, "white", "white"), 0);
  assert.equal(settledPosition(2, "white", "white"), 0);
  assert.equal(settledPosition(3, "white", "white"), 2);
  // Trixie black: nothing before her first move.
  assert.equal(settledPosition(1, "black", "white"), null);
  assert.equal(settledPosition(2, "black", "white"), 1);
  assert.equal(settledPosition(3, "black", "white"), 1);
  assert.equal(settledPosition(4, "black", "white"), 3);
});

test("live, a line that names an unplayed move or gives advice is refused", () => {
  const played = ["e4", "e5", "Nf3", "Nc6", "Bc4"];
  assert.equal(liveMoveProblem("That Bc4 was cheeky, I love it.", played), null);
  assert.equal(liveMoveProblem("I'm feeling good about this one.", played), null);
  assert.match(liveMoveProblem("Nd4 would be so funny here", played) ?? "", /wasn't played/);
  assert.match(liveMoveProblem("maybe g1f3 next", played) ?? "", /engine notation/);
  assert.match(liveMoveProblem("you should take the pawn", played) ?? "", /advice/);
  assert.match(liveMoveProblem("Watch out for your queen!", played) ?? "", /advice/);
  assert.match(liveMoveProblem("your knight is hanging", played) ?? "", /advice/);
  assert.match(liveMoveProblem("what's the best move here?", played) ?? "", /advice/);
});

test("fair play is checked only while a game is on", () => {
  const game = { status: "started", moves: ["e4"] } as unknown as GameView;
  assert.ok(fairPlayCheck(game, "the best move is Qh5"));
  assert.equal(fairPlayCheck({ ...game, status: "mate" } as GameView, "the best move was Qh5"), null);
  assert.equal(fairPlayCheck(null, "Qh5!"), null);
});

test("a reworded explanation keeps to its facts", () => {
  const allow = { san: ["Ba6", "bxa6"], squares: ["a6", "c4"] };
  assert.equal(rephraseProblem("[sighs] Ouch. My bishop on a6 just got eaten by bxa6. Rude.", allow), null);
  assert.equal(rephraseProblem("[sighs] I put my bishop on a-six. Big mistake.", allow), null);
  assert.match(rephraseProblem("Nxe5 was better", allow) ?? "", /move that isn't in the facts/);
  assert.match(rephraseProblem("my bishop went to f7", allow) ?? "", /square that isn't in the facts/);
  assert.match(rephraseProblem("my bishop went to f seven", allow) ?? "", /square/);
  assert.match(rephraseProblem("that cost me 3 points", allow) ?? "", /number/);
  assert.match(rephraseProblem("the engine hated it", allow) ?? "", /engine talk/);
  assert.match(rephraseProblem("I'm minus three now", allow) ?? "", /engine talk/);
  assert.match(rephraseProblem("my winning chances dropped", allow) ?? "", /engine talk/);
  assert.match(rephraseProblem("I should take back on a6", allow) ?? "", /advice/);
  assert.match(rephraseProblem("see lichess.org", allow) ?? "", /link/);
  assert.match(rephraseProblem("a".repeat(401), allow) ?? "", /too long/);
  assert.match(rephraseProblem("   ", allow) ?? "", /nothing/);
});
