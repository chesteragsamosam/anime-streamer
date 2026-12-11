import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE } from "../../shared/dialogue";
import type { MoveCommentMode } from "../../shared/types";
import { replayMoves } from "./game-state";
import { defaultGameTalk } from "../../shared/game-talk";
import { MoveCommentator, moveKind, moveTrigger, triggerPriority, type CommentatorDeps } from "./move-comments";

/** The default wait between two move comments. */
const MOVE_GAP_MS = defaultGameTalk().moveGapSec * 1000;

/** The last move after playing these UCI moves from the start (or a FEN). */
const lastOf = (moves: string, fen?: string) => {
  const last = replayMoves(fen, moves).last;
  assert.ok(last, "a move was played");
  return last;
};

test("tells each piece and every special move apart", () => {
  assert.equal(moveKind(lastOf("e2e4")), "pawn_move");
  assert.equal(moveKind(lastOf("g1f3")), "knight_move");
  assert.equal(moveKind(lastOf("e2e4 e7e5 f1c4")), "bishop_move");
  assert.equal(moveKind(lastOf("h2h4 a7a6 h1h3")), "rook_move");
  assert.equal(moveKind(lastOf("e2e4 e7e5 d1h5")), "queen_move");
  assert.equal(moveKind(lastOf("e2e4 e7e5 e1e2")), "king_move");
  // Castling arrives as e1g1 or as king-takes-rook (e1h1); both are castling, not a king walk.
  assert.equal(moveKind(lastOf("e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1")), "castle_short");
  assert.equal(moveKind(lastOf("e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1h1")), "castle_short");
  assert.equal(moveKind(lastOf("d2d4 d7d5 b1c3 b8c6 c1f4 c8f5 d1d2 d8d7 e1c1")), "castle_long");
  assert.equal(moveKind(lastOf("e2e4 a7a6 e4e5 d7d5 e5d6")), "en_passant");
  const promo = "4k3/P7/8/8/8/8/8/4K3 w - - 0 1";
  assert.equal(moveKind(lastOf("a7a8q", promo)), "promotion");
  assert.equal(moveKind(lastOf("a7a8n", promo)), "underpromotion");
});

test("her moves and her opponent's get their own lines", () => {
  const knight = lastOf("g1f3");
  assert.equal(moveTrigger(knight, "white"), "my_knight_move");
  assert.equal(moveTrigger(knight, "black"), "opponent_knight_move");
  // Every trigger the commentator can ask for has at least three lines.
  for (const side of ["my", "opponent"]) {
    for (const kind of ["pawn_move", "knight_move", "bishop_move", "rook_move", "queen_move", "king_move", "castle_short", "castle_long", "en_passant", "promotion", "underpromotion"]) {
      const n = DIALOGUE.filter((l) => l.trigger === `${side}_${kind}`).length;
      assert.ok(n >= 3, `${side}_${kind} has ${n} lines`);
    }
  }
});

function setup(over: Partial<CommentatorDeps> & { modeIs?: MoveCommentMode } = {}) {
  const said: string[] = [];
  let now = 0;
  let quiet = true;
  let queueEmpty = true;
  const c = new MoveCommentator({
    mode: () => over.modeIs ?? "every",
    quiet: () => quiet,
    queueEmpty: () => queueEmpty,
    say: (l) => said.push(l.id),
    now: () => now,
    random: () => 0,
    ...over,
  });
  return {
    c,
    said,
    later: (ms: number) => (now += ms),
    busy: (talking: boolean, waiting: boolean) => {
      quiet = !talking && !waiting;
      queueEmpty = !waiting;
    },
  };
}

const pawn = lastOf("e2e4");
const enPassant = lastOf("e2e4 a7a6 e4e5 d7d5 e5d6");

test("comments on a move when she's quiet, at most once per gap; urgent ones don't wait", () => {
  const t = setup();
  assert.equal(t.c.onMove(pawn, "white")?.trigger, "my_pawn_move");
  // Within the gap: nothing, not even en passant (special, but not urgent).
  t.later(MOVE_GAP_MS - 1);
  assert.equal(t.c.onMove(enPassant, "white"), null);
  // An urgent one (a royal fork) doesn't wait…
  assert.equal(t.c.onMove(pawn, "white", [{ trigger: "my_royal_fork", special: true }])?.trigger, "my_royal_fork");
  // …and is said even while she's talking, as long as nothing is waiting.
  t.later(1_000);
  t.busy(true, false);
  assert.equal(t.c.onMove(pawn, "white", [{ trigger: "opponent_double_check", special: true }])?.trigger, "opponent_double_check");
  // She's talking: an ordinary move gets nothing, even after the gap.
  t.later(MOVE_GAP_MS);
  assert.equal(t.c.onMove(pawn, "white"), null);
  // With something waiting, even an urgent move stays quiet.
  t.busy(true, true);
  assert.equal(t.c.onMove(pawn, "white", [{ trigger: "my_royal_fork", special: true }]), null);
  assert.equal(t.said.length, 3);
});

test("the most special thing about the move wins, by its lines' priority", () => {
  assert.ok(triggerPriority("my_royal_fork")! > triggerPriority("my_knight_captures")!);
  assert.equal(triggerPriority("no_such_trigger"), null);
  const t = setup();
  const events = [
    { trigger: "my_knight_captures", special: false },
    { trigger: "no_such_trigger", special: true },
    { trigger: "opponent_king_in_check", special: true },
    { trigger: "my_fianchetto", special: false },
  ];
  assert.equal(t.c.onMove(pawn, "white", events)?.trigger, "opponent_king_in_check");
});

test("the pacing settings: the gap, what's urgent, and long games keep to special moves", () => {
  let talk = { ...defaultGameTalk(), moveGapSec: 10, urgentPriority: 101 };
  let style: "think" | "moves" = "moves";
  const t = setup({ talk: () => talk, style: () => style });
  assert.ok(t.c.onMove(pawn, "white"));
  t.later(10_000);
  assert.ok(t.c.onMove(pawn, "white"), "a 10 s gap");
  // Nothing is urgent at 101: even a royal fork waits.
  t.later(1_000);
  assert.equal(t.c.onMove(pawn, "white", [{ trigger: "my_royal_fork", special: true }]), null);
  // A long game: the ordinary pawn move is skipped, en passant still gets its line.
  talk = defaultGameTalk();
  style = "think";
  t.later(MOVE_GAP_MS);
  assert.equal(t.c.onMove(pawn, "white"), null);
  assert.equal(t.c.onMove(enPassant, "white")?.trigger, "my_en_passant");
});

test("lines don't repeat while there are others", () => {
  const t = setup();
  for (let i = 0; i < 4; i++) {
    t.c.onMove(pawn, "black"); // opponent's pawn: 4 lines
    t.later(MOVE_GAP_MS);
  }
  assert.equal(new Set(t.said).size, 4);
  // All used: the one said longest ago comes back first.
  t.c.onMove(pawn, "black");
  assert.equal(t.said[4], t.said[0]);
});

test("big moments: said when nothing is waiting, in every setting but off", () => {
  assert.ok(setup({ modeIs: "special" }).c.react("trixie_sacrifice"));
  const t = setup();
  assert.equal(t.c.react("brilliant_move_or_tactic")?.trigger, "brilliant_move_or_tactic");
  // It counts as her last comment: an ordinary move right after stays quiet.
  t.later(500);
  assert.equal(t.c.onMove(pawn, "white"), null);
  // Something already waiting: skip it rather than say it late.
  t.busy(true, true);
  assert.equal(t.c.react("opponent_blunder"), null);
  // Off means off; an unknown trigger has no lines.
  assert.equal(setup({ modeIs: "off" }).c.react("trixie_blunder"), null);
  assert.equal(setup().c.react("no_such_trigger"), null);
  // Every reaction the move judge can fire has lines.
  for (const trigger of ["trixie_blunder", "brilliant_move_or_tactic", "trixie_sacrifice", "opponent_blunder", "opponent_sacrifice"]) {
    assert.ok(DIALOGUE.filter((l) => l.trigger === trigger).length >= 5, `${trigger} has lines`);
  }
});

test("the setting: special moves only, or off; and no comment on mate", () => {
  const special = setup({ modeIs: "special" });
  assert.equal(special.c.onMove(pawn, "white"), null);
  assert.ok(special.c.onMove(enPassant, "white"));

  const off = setup({ modeIs: "off" });
  assert.equal(off.c.onMove(enPassant, "white"), null);

  // Fool's mate: the game-over lines take it from here.
  const mate = lastOf("f2f3 e7e5 g2g4 d8h4");
  assert.ok(mate.san.endsWith("#"));
  assert.equal(setup().c.onMove(mate, "black"), null);
});

test("a comment that isn't said (her own talk off, Gemini busy) doesn't start the gap", () => {
  let now = 0;
  let accept = false;
  const said: string[] = [];
  const c = new MoveCommentator({
    mode: () => "every",
    quiet: () => true,
    queueEmpty: () => true,
    say: (l) => (accept ? said.push(l.id) > 0 : false),
    now: () => now,
    random: () => 0,
  });
  const move = { from: "e2", to: "e4", san: "e4", color: "w", piece: "p", flags: "b" } as unknown as Parameters<MoveCommentator["onMove"]>[0];
  assert.equal(c.onMove(move, "white"), null, "refused");
  accept = true;
  now = 1_000;
  assert.ok(c.onMove(move, "white"), "the next move may still get a comment: no 30 s gap started");
  assert.equal(said.length, 1);
});
