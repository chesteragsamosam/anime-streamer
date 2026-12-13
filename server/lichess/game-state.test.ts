import { test } from "node:test";
import assert from "node:assert/strict";
import { botColor, buildGameView, lastRematchMoment, recordVs, replayMoves, resultFor } from "./game-state";
import type { GameFull, GameState } from "./types";

test("replayMoves builds SAN, FEN and turn", () => {
  const r = replayMoves("startpos", "e2e4 e7e5 g1f3");
  assert.deepEqual(r.san, ["e4", "e5", "Nf3"]);
  assert.equal(r.turn, "black");
  assert.equal(r.fen, "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2");
});

test("replayMoves accepts king-to-rook castling and normalises it", () => {
  const moves = "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6";
  const a = replayMoves("startpos", `${moves} e1h1`);
  const b = replayMoves("startpos", `${moves} e1g1`);
  assert.equal(a.san.at(-1), "O-O");
  assert.equal(a.uci.at(-1), "e1g1");
  assert.equal(a.fen, b.fen);
});

test("replayMoves handles promotion and a custom start", () => {
  const r = replayMoves("8/P7/8/8/8/8/8/k6K w - - 0 1", "a7a8q");
  assert.equal(r.san[0], "a8=Q+");
  assert.equal(r.uci[0], "a7a8q");
});

test("replayMoves throws on an illegal move", () => {
  assert.throws(() => replayMoves("startpos", "e2e5"));
});

const state = (over: Partial<GameState> = {}): GameState => ({
  type: "gameState",
  moves: "",
  wtime: 180_000,
  btime: 180_000,
  winc: 2_000,
  binc: 2_000,
  status: "started",
  ...over,
});

const full = (over: Partial<GameFull> = {}): GameFull => ({
  type: "gameFull",
  id: "game1234",
  variant: { key: "standard" },
  clock: { initial: 180_000, increment: 2_000 },
  speed: "blitz",
  rated: true,
  white: { id: "trixie_tal", name: "Trixie_Tal", title: "BOT", rating: 1900 },
  black: { id: "fan", name: "Fan", rating: 1500 },
  initialFen: "startpos",
  state: state(),
  ...over,
});

test("botColor matches the account case-insensitively", () => {
  assert.equal(botColor(full(), "Trixie_Tal"), "white");
  assert.equal(botColor(full(), "fan"), "black");
  assert.equal(botColor(full(), "someone"), null);
});

test("buildGameView fills the overlay's view", () => {
  const { view } = buildGameView(full(), state({ moves: "e2e4", wtime: 179_000 }), "white", 1000, { evalCp: 30 });
  assert.equal(view.url, "https://lichess.org/game1234");
  assert.equal(view.lastMove, "e2e4");
  assert.deepEqual(view.moves, ["e4"]);
  assert.equal(view.turn, "black");
  assert.equal(view.white.clockMs, 179_000);
  assert.equal(view.white.title, "BOT");
  assert.equal(view.timeControl, "3+2");
  assert.equal(view.clockRunning, false);
  assert.equal(view.evalCp, 30);
  assert.equal(view.clockAt, 1000);
});

test("buildGameView names Lichess's AI and starts clocks after two moves", () => {
  const { view } = buildGameView(full({ black: { aiLevel: 3 } }), state({ moves: "e2e4 e7e5" }), "white", 0);
  assert.equal(view.black.name, "Stockfish level 3");
  assert.equal(view.clockRunning, true);
});

test("resultFor", () => {
  assert.equal(resultFor("started", undefined, "white"), null);
  assert.equal(resultFor("aborted", undefined, "white"), null);
  assert.equal(resultFor("mate", "white", "white"), "win");
  assert.equal(resultFor("resign", "black", "white"), "loss");
  assert.equal(resultFor("stalemate", undefined, "black"), "draw");
  assert.equal(resultFor("outoftime", undefined, "black"), "draw");
});

test("recordVs: her side of each game, skipping aborted games and the one on now", () => {
  const g = (id: string, status: string, white: string, winner?: "white" | "black") => ({ id, status, winner, players: { white: { user: { id: white } } } });
  const games = [
    g("1", "mate", "trixie_tal", "white"), // she was White and won
    g("2", "resign", "opp", "white"), // she was Black and lost
    g("3", "draw", "opp"),
    g("4", "aborted", "opp"),
    g("5", "outoftime", "Trixie_Tal", "black"), // lost on time
    g("6", "mate", "opp", "black"), // the game on now
  ];
  assert.deepEqual(recordVs(games, "Trixie_Tal", "6"), { wins: 1, draws: 1, losses: 2 });
});

test("rematch detail uses the most recent finished game with both exact account IDs", () => {
  const players = { white: { user: { id: "pawn_storm" } }, black: { user: { id: "trixie" } } };
  const older = { id: "older", players, status: "mate", winner: "black" as const };
  const last = { id: "last", players, status: "outoftime", winner: "white" as const };
  const current = { ...older, id: "current" };
  const aborted = { ...older, id: "aborted", status: "aborted", winner: undefined };
  const other = { ...older, id: "other", players: { ...players, white: { user: { id: "pawn_storm2" } } } };
  assert.equal(lastRematchMoment([current, aborted, other, last, older], "Trixie", "Pawn_Storm", "current"), "lost_on_time");
  assert.equal(lastRematchMoment([current, aborted, other], "Trixie", "Pawn_Storm", "current"), undefined);
  assert.equal(lastRematchMoment([{ ...last, status: "resign" }, older], "Trixie", "Pawn_Storm", "current"), undefined);
  assert.equal(lastRematchMoment([{ ...last, winner: undefined, status: "stalemate" }], "Trixie", "Pawn_Storm", "current"), "stalemate");
});
