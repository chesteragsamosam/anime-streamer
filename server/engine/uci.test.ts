import { test } from "node:test";
import assert from "node:assert/strict";
import { keepLine, parseBestmove, parseInfo, positionCommand, toWhitePov } from "./uci";

test("parseInfo reads Patricia's info line", () => {
  const info = parseInfo("info multipv 1 depth 12 seldepth 18 score cp 34 nodes 12345 nps 1000000 time 12 pv e2e4 e7e5");
  assert.deepEqual(info, { multipv: 1, depth: 12, score: { cp: 34 }, pv: ["e2e4", "e7e5"] });
});

test("parseInfo reads mate scores, multipv and bounds", () => {
  assert.deepEqual(parseInfo("info multipv 3 depth 5 score mate -2 pv a2a3"), { multipv: 3, depth: 5, score: { mate: -2 }, pv: ["a2a3"] });
  assert.equal(parseInfo("info depth 9 score cp 120 lowerbound nodes 5")?.bound, "lowerbound");
});

test("keepLine keeps the newest exact line per candidate", () => {
  const feed = [
    "info multipv 1 depth 8 score cp 40 pv e2e4 e7e5 g1f3",
    "info multipv 2 depth 8 score cp 25 pv d2d4 d7d5",
    "info multipv 1 depth 9 score cp 90 lowerbound pv c2c4", // a bound: skipped
    "info multipv 1 depth 9 score cp 35 pv e2e4 c7c5 g1f3",
  ];
  const lines = feed.reduce((acc, l) => keepLine(acc, parseInfo(l)!), [] as ReturnType<typeof keepLine>);
  assert.deepEqual(
    lines.map((l) => [l.multipv, l.score, l.pv.join(" ")]),
    [
      [1, { cp: 35 }, "e2e4 c7c5 g1f3"],
      [2, { cp: 25 }, "d2d4 d7d5"],
    ],
  );
});

test("parseInfo ignores strings and other lines", () => {
  assert.equal(parseInfo("info string NNUE loaded"), null);
  assert.equal(parseInfo("bestmove e2e4"), null);
  assert.equal(parseInfo("readyok"), null);
});

test("parseBestmove", () => {
  assert.deepEqual(parseBestmove("bestmove e7e8q ponder a1a2"), { move: "e7e8q" });
  assert.deepEqual(parseBestmove("bestmove (none)"), { move: null });
  assert.deepEqual(parseBestmove("bestmove 0000"), { move: null });
  assert.equal(parseBestmove("info depth 1"), null);
});

test("toWhitePov flips Black's scores", () => {
  assert.deepEqual(toWhitePov({ cp: 50 }, "white"), { cp: 50 });
  assert.deepEqual(toWhitePov({ cp: 50 }, "black"), { cp: -50 });
  assert.deepEqual(toWhitePov({ mate: 3 }, "black"), { mate: -3 });
});

test("positionCommand", () => {
  assert.equal(positionCommand("startpos", []), "position startpos");
  assert.equal(positionCommand(undefined, ["e2e4", "e7e5"]), "position startpos moves e2e4 e7e5");
  assert.equal(positionCommand("8/8/8/8/8/8/8/K6k w - - 0 1", ["a1a2"]), "position fen 8/8/8/8/8/8/8/K6k w - - 0 1 moves a1a2");
});

test("goCommand passes the real clocks through", async () => {
  const { goCommand } = await import("./uci");
  assert.equal(goCommand({ wtime: 180000, btime: 175500.4, winc: 2000, binc: 2000 }), "go wtime 180000 btime 175500 winc 2000 binc 2000");
  assert.equal(goCommand({ wtime: 0, btime: -50, winc: -1, binc: 0 }), "go wtime 1 btime 1 winc 0 binc 0");
});
