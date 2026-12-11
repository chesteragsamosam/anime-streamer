import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE } from "../../shared/dialogue";
import { replayMoves } from "./game-state";
import { MoveCommentator } from "./move-comments";
import { moveEvents } from "./move-events";
import type { Color } from "./types";

/** What the last of these UCI moves did, from Trixie's side, most important first. */
function events(moves: string, trixie: Color, fen?: string): string[] {
  const r = replayMoves(fen, moves);
  assert.ok(r.last && r.before, "a move was played");
  return moveEvents(r.before, r.last, trixie, r.previous).map((e) => e.trigger);
}
const first = (moves: string, trixie: Color, fen?: string) => events(moves, trixie, fen)[0];

const FRIED_LIVER = "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 f6d5 g5f7";
const QUEEN_TRADE = "d2d4 e7e5 d4e5 d7d6 e5d6 d8d6 d1d6 f8d6";

test("captures name the piece that took, for either side", () => {
  assert.equal(first("e2e4 d7d5 e4d5", "white"), "my_pawn_captures");
  assert.equal(first("e2e4 d7d5 e4d5", "black"), "opponent_pawn_captures");
  assert.equal(first("e2e4 d7d5 e4d5 d8d5", "white"), "opponent_queen_captures");
});

test("a queen taken, and a queen trade", () => {
  assert.equal(first("e2e4 e7e5 g1f3 d8h4 f3h4", "white"), "my_takes_queen");
  assert.equal(first("e2e4 e7e5 g1f3 d8h4 f3h4", "black"), "opponent_takes_queen");
  assert.equal(first(QUEEN_TRADE.split(" ").slice(0, -1).join(" "), "white"), "my_takes_queen");
  // Taking back the queen right away is a trade, not a win.
  assert.equal(first(QUEEN_TRADE, "black"), "queens_traded");
});

test("forks, checks and attacks on the queen", () => {
  // Nxf7 hits the queen on d8 and the rook on h8: the fork beats the pawn capture.
  const fork = events(FRIED_LIVER, "white");
  assert.deepEqual(fork.slice(0, 2), ["my_knight_fork", "my_fork"]);
  assert.ok(fork.includes("my_knight_captures"));
  assert.equal(first(FRIED_LIVER, "black"), "opponent_knight_fork");
  // Qh5+ : her king is in check (she plays Black).
  assert.equal(first("e2e4 f7f5 d1h5", "black"), "my_king_in_check");
  assert.equal(first("e2e4 f7f5 d1h5", "white"), "opponent_king_in_check");
  // …Nf6 attacks the queen on h5.
  assert.equal(first("e2e4 e7e5 d1h5 g8f6", "white"), "my_queen_threatened");
  // An attack that already existed isn't news: the queen is still attacked after …Nc6.
  assert.ok(!events("e2e4 e7e5 d1h5 g8f6 b1c3 b8c6", "white").includes("my_queen_threatened"));
  // A defended pawn attacked by a pawn is nothing to talk about.
  assert.deepEqual(events("e2e4 d7d5", "white"), ["opponent_pawn_move"]);
});

test("tactics: royal fork, skewer, pin, double and discovered check, hers or against her", () => {
  // Nc7+ hits the king on e8 and the queen on a8.
  const royal = "q3k3/8/8/1N6/8/8/8/4K3 w - - 0 1";
  assert.deepEqual(events("b5c7", "white", royal).slice(0, 3), ["my_royal_fork", "my_knight_fork", "my_fork"]);
  assert.equal(first("b5c7", "black", royal), "opponent_royal_fork");

  // Bc4+ (defended by the b3 pawn): the king on d5 must step aside, then the queen on g8 falls.
  const skewer = "6q1/8/B7/3k4/8/1P6/8/4K3 w - - 0 1";
  assert.equal(first("a6c4", "white", skewer), "my_skewer");
  assert.equal(first("a6c4", "black", skewer), "opponent_skewer");
  // Without the pawn the king just takes the bishop: no skewer.
  assert.ok(!events("a6c4", "white", "6q1/8/B7/3k4/8/8/8/4K3 w - - 0 1").includes("my_skewer"));

  // Bb5 pins the c6 knight to the king (the d-pawn is out of the way).
  assert.equal(first("e2e4 d7d6 d2d4 b8c6 f1b5", "white"), "my_pin");
  assert.equal(first("e2e4 d7d6 d2d4 b8c6 f1b5", "black"), "opponent_pin");
  // A rook "pinning" a rook that can just take it back isn't a pin.
  assert.ok(!events("a1a5", "white", "4k3/8/8/8/8/8/8/R3K3 w - - 0 1").includes("my_pin"));

  // Nf6+ checks with the knight and uncovers the rook on e1: double check. Nc5 uncovers it only.
  const battery = "4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1";
  assert.equal(first("e4f6", "white", battery), "my_double_check");
  assert.equal(first("e4f6", "black", battery), "opponent_double_check");
  assert.equal(first("e4c5", "white", battery), "my_discovered_check");
  assert.equal(first("e4c5", "black", battery), "opponent_discovered_check");
  // Castling with check is the rook's own check, not a discovered one.
  const castle = events("e1g1", "white", "5k2/8/8/8/8/8/8/4K2R w K - 0 1");
  assert.ok(castle.includes("opponent_king_in_check") && !castle.includes("my_discovered_check"));
});

test("lesser pieces attacked, a pawn about to promote, rooks connecting, a fianchetto", () => {
  // Bg2 attacks the undefended rook on a8 (and is a fianchetto, which matters less).
  const bishop = events("f1g2", "white", "r3k3/8/8/8/8/8/8/4KB2 w - - 0 1");
  assert.deepEqual(bishop.slice(0, 2), ["opponent_rook_threatened", "my_fianchetto"]);
  assert.equal(first("a6a7", "white", "7k/8/P7/8/8/8/8/K7 w - - 0 1"), "my_pawn_near_promotion");
  assert.equal(first("h2h1", "white", "4k3/8/8/8/8/6K1/7R/R7 w - - 0 1"), "my_rook_battery");
  assert.equal(first("g2g3 d7d5 f1g2", "white"), "my_fianchetto");
  // Late in the game it's just a bishop move.
  assert.equal(first("f1g2", "white", "4k3/8/8/8/8/6P1/8/4KB2 w - - 0 30"), "my_bishop_move");
});

test("plain moves still get their usual comment, castling and en passant too", () => {
  assert.deepEqual(events("g1f3", "white"), ["my_knight_move"]);
  assert.equal(first("e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1", "white"), "my_castle_short");
  assert.equal(first("e2e4 a7a6 e4e5 d7d5 e5d6", "black"), "opponent_en_passant");
});

test("every event has lines, for both sides", () => {
  const kinds = [
    "pawn_captures", "knight_captures", "bishop_captures", "rook_captures", "queen_captures", "king_captures",
    "takes_queen", "queen_threatened", "rook_threatened", "knight_threatened", "bishop_threatened",
    "fork", "king_in_check", "pawn_near_promotion", "rook_battery", "fianchetto",
    "knight_fork", "royal_fork", "skewer", "pin", "double_check", "discovered_check",
  ];
  for (const side of ["my", "opponent"]) {
    for (const kind of kinds) {
      const n = DIALOGUE.filter((l) => l.trigger === `${side}_${kind}`).length;
      assert.ok(n >= 4, `${side}_${kind} has ${n} lines`);
    }
  }
  assert.ok(DIALOGUE.filter((l) => l.trigger === "queens_traded").length >= 3);
});

test("the commentator says the most important event it has room for", () => {
  const said: string[] = [];
  let mode: "every" | "special" = "every";
  const c = new MoveCommentator({ mode: () => mode, quiet: () => true, queueEmpty: () => true, say: (l) => said.push(l.trigger ?? ""), now: () => (said.length + 1) * 10_000, random: () => 0 });
  const r = replayMoves(undefined, FRIED_LIVER);
  const evs = moveEvents(r.before!, r.last!, "white", r.previous);
  assert.equal(c.onMove(r.last!, "white", evs)?.trigger, "my_knight_fork");
  // In "special" mode an ordinary capture is skipped.
  mode = "special";
  const cap = replayMoves(undefined, "e2e4 d7d5 e4d5");
  assert.equal(c.onMove(cap.last!, "white", moveEvents(cap.before!, cap.last!, "white", cap.previous)), null);
});
