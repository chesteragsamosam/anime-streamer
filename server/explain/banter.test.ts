import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import type { ExplainSettings, GameView, StreamState } from "../../shared/types";
import { defaultExplain } from "../stream-settings";
import { BANTER_LINES, BoardBanter, boardMoment } from "./banter";
import type { SpeakRequest } from "./explainer";
import { liveMoveProblem } from "./fair-play";

const ALL = { pawns: true, bishops: true, rooks: true };
const EXCHANGE = "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6".split(" ");

function fenAfter(moves: readonly string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
}

test("every banter line is fair play: no moves, no squares, no advice", () => {
  for (const line of BANTER_LINES) {
    assert.equal(liveMoveProblem(line, []), null, line);
    assert.doesNotMatch(line, /\b[a-h][1-8]\b/, line);
  }
});

test("the bishop pair, then doubled pawns, after ...dxc6", () => {
  const before = fenAfter(EXCHANGE);
  const pair = boardMoment(before, "d7c6", "white", 0, ALL);
  assert.equal(pair?.topic, "bishops");
  assert.equal(pair?.own, false);
  assert.equal(pair?.text, "You've got the bishop pair now. Fine, enjoy them.");
  const doubled = boardMoment(before, "d7c6", "white", 0, { ...ALL, bishops: false });
  assert.deepEqual([doubled?.topic, doubled?.own, doubled?.text], ["pawns", false, "Doubled pawnies for you! Cute."]);
  // From Black's side the same move is about her own pawns.
  assert.equal(boardMoment(before, "d7c6", "black", 1, { ...ALL, bishops: false })?.text, "Okay, doubled pawnies. It's a style choice.");
  assert.equal(boardMoment(before, "d7c6", "white", 0, { pawns: false, bishops: false, rooks: true }), null);
});

test("a lonely pawn after a capture", () => {
  const m = boardMoment("4k3/8/8/8/8/2p5/PP6/4K3 b - - 0 1", "c3b2", "white", 0, ALL);
  assert.deepEqual([m?.topic, m?.own], ["pawns", true]);
  assert.match(m?.text ?? "", /all alone/);
});

test("a rook moving onto an open file, not along it", () => {
  const fen = "4k3/8/8/8/8/8/8/R3K3 w - - 0 1";
  assert.deepEqual([boardMoment(fen, "a1d1", "white", 0, ALL)?.topic, boardMoment(fen, "a1d1", "white", 0, ALL)?.own], ["rooks", true]);
  assert.equal(boardMoment(fen, "a1a5", "white", 0, ALL), null);
  assert.equal(boardMoment("4k3/3p4/8/8/8/8/8/R3K3 w - - 0 1", "a1d1", "white", 0, ALL), null, "a pawn on the file");
  assert.equal(boardMoment(fen, "e1e2", "white", 0, ALL), null, "nothing changed");
});

function rig(settings: Partial<ExplainSettings> = {}, quiet = () => true) {
  let now = 1_000_000;
  const game: GameView = {
    id: "g1",
    fen: fenAfter([]),
    trixieColor: "white",
    white: { name: "Trixie" },
    black: { name: "Opponent" },
    turn: "white",
    moves: [],
    status: "started",
    clockAt: 0,
  };
  const state = { game, moveComments: "every", brain: { settings: { ownTalk: "scripted" } } } as unknown as StreamState;
  const ex = { ...defaultExplain(), ...settings };
  const said: SpeakRequest[] = [];
  const banter = new BoardBanter({
    state: () => state,
    settings: () => ex,
    speak: (r) => (quiet() ? (said.push(r), true) : false),
    log: { info: () => {} },
    now: () => now,
  });
  banter.sync();
  const play = (moves: readonly string[]) => {
    for (let i = game.moves.length; i < moves.length; i++) {
      game.moves = moves.slice(0, i + 1);
      banter.sync();
    }
  };
  return { banter, game, state, said, play, wait: (ms: number) => (now += ms) };
}

test("she banters during a live game, as often as the setting allows", () => {
  const r = rig({ banter: "sometimes" });
  r.play([...EXCHANGE, "dxc6"]);
  assert.equal(r.said.length, 1);
  assert.deepEqual([r.said[0].kind, r.said[0].id], ["banter", "banter_g1_8"]);
  // Another moment soon after (...Bxf3 gxf3 doubles her pawns): too soon.
  r.play([...EXCHANGE, "dxc6", "O-O", "Bg4", "h3", "Bxf3", "gxf3"]);
  assert.equal(r.said.length, 1);
});

test("quiet when off, when the game isn't live, or when her own talk or move comments are off", () => {
  const moves = [...EXCHANGE, "dxc6"];
  assert.equal(rig({ banter: "off" }).said.length, 0);
  const off = rig({ banter: "off" });
  off.play(moves);
  assert.deepEqual(off.said, []);
  const over = rig();
  over.game.status = "mate";
  over.play(moves);
  assert.deepEqual(over.said, []);
  const noTalk = rig();
  (noTalk.state.brain.settings as { ownTalk: string }).ownTalk = "off";
  noTalk.play(moves);
  assert.deepEqual(noTalk.said, []);
  const noComments = rig();
  (noComments.state as { moveComments: string }).moveComments = "off";
  noComments.play(moves);
  assert.deepEqual(noComments.said, []);
});

test("a moment she can't say because she's talking is let go, and doesn't use up the gap", () => {
  let quiet = false;
  const r = rig({ banter: "often" }, () => quiet);
  r.play([...EXCHANGE, "dxc6"]);
  assert.equal(r.said.length, 0);
  quiet = true;
  r.play([...EXCHANGE, "dxc6", "O-O"]);
  assert.equal(r.said.length, 0, "the doubled pawns were old news");
  r.play([...EXCHANGE, "dxc6", "O-O", "Bg4", "h3", "Bxf3", "gxf3"]);
  assert.equal(r.said.length, 1, "her doubled pawns: said at once, the missed moment didn't count");
  assert.match(r.said[0].text, /^(Doubled pawnies\? Fine|Okay, doubled pawnies|My pawnies are stacking up)/);
});

test("a new game starts fresh", () => {
  const r = rig({ banter: "often" });
  r.play([...EXCHANGE, "dxc6"]);
  r.game.id = "g2";
  r.game.moves = [];
  r.banter.sync();
  r.play([...EXCHANGE, "dxc6"]);
  assert.equal(r.said.length, 2);
});
