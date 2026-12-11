/**
 * Offline check of the Stockfish explainer (server/explain): plays a game through it move by move,
 * with the real Stockfish, and prints what Trixie would say live (explanations and board banter),
 * what !eval would answer, and her review after the game.
 * Nothing reaches the stream, and nothing is paid for (no Gemini, no ElevenLabs).
 *
 *   pnpm explain                                   (a short sample game)
 *   pnpm explain -- --moves "e4 e5 Nf3 Nc6 …"      (SAN moves from the start)
 *   pnpm explain -- --pgn game.pgn --trixie black  (a PGN file; Trixie's colour, default white)
 *   pnpm explain -- --eval                         (also !eval after every move)
 *   pnpm explain -- --log                          (also the explainer's log: judgements, what it said)
 *
 * Stockfish comes from STOCKFISH_PATH in .env (default engine/stockfish.exe), or --stockfish <path>.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";
import { config, stockfishPath } from "../server/config";
import { Explainer, type SpeakRequest } from "../server/explain/explainer";
import { BoardBanter } from "../server/explain/banter";
import { StockfishEngine } from "../server/explain/stockfish";
import { defaultExplain } from "../server/stream-settings";
import type { GameView, StreamState } from "../shared/types";

// A Ruy Lopez where White drops a knight and Black drops it back.
const SAMPLE = "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7 Nbd2 Nc6 Nf1 cxd4 cxd4 Nxd4 Nxd4 exd4 Qxd4 Be6 Ng3 Rac8";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const trixie = opt("trixie") === "black" ? "black" : "white";
const evalEvery = args.includes("--eval");
const showLog = args.includes("--log");
const enginePath = opt("stockfish") ? resolve(opt("stockfish")!) : stockfishPath;
if (!existsSync(enginePath)) {
  console.error(`Stockfish not found at ${enginePath}. Put it in engine/ (see engine/README.md), set STOCKFISH_PATH, or pass --stockfish <path>.`);
  process.exit(1);
}

function movesFrom(): string[] {
  const pgnPath = opt("pgn");
  if (pgnPath) {
    const chess = new Chess();
    chess.loadPgn(readFileSync(pgnPath, "utf8"));
    return chess.history();
  }
  return (opt("moves") ?? SAMPLE).trim().split(/\s+/);
}

const moves = movesFrom();
const board = new Chess();
const view: GameView = {
  id: "offline",
  fen: board.fen(),
  trixieColor: trixie,
  white: { name: trixie === "white" ? "Trixie" : "Opponent" },
  black: { name: trixie === "black" ? "Trixie" : "Opponent" },
  turn: "white",
  moves: [],
  status: "started",
  clockAt: Date.now(),
};
const state = {
  game: view,
  moveComments: "every",
  brain: { settings: { ownTalk: "scripted" } },
  bot: { thinking: false },
} as unknown as StreamState;

const said: SpeakRequest[] = [];
const engine = new StockfishEngine({ path: enginePath, threads: config.EXPLAINER_THREADS, hashMb: config.EXPLAINER_HASH_MB });
const explainer = new Explainer({
  engine,
  movetimeMs: config.EXPLAINER_MOVETIME_MS,
  state: () => state,
  settings: defaultExplain,
  patriciaBusy: () => false,
  speak: (req) => {
    said.push(req);
    return true;
  },
  showReview: (view) => {
    if (!view) return void console.log("  [board: back to the game]");
    const f = view.frames;
    const drawn = (i: number) => {
      const arrows = f[i]!.arrows.map((x) => `${x.color} ${x.from}→${x.to}`).join(", ");
      return `${arrows ? ` · arrows: ${arrows}` : ""}${f[i]!.marks.length ? ` · ringed: ${f[i]!.marks.join(", ")}` : ""}`;
    };
    if (f.length === 1) return void console.log(`  [board: ${view.title} · ${f[0]!.fen}${drawn(0)}]`);
    const moves = f.slice(1).map((x) => x.lastMove ?? "?").join(" ");
    const how = view.speech ? `slides ${moves} as she says each move` : `slides ${moves}, ${view.gapMs} ms a move`;
    console.log(`  [board: ${view.title} · ${how}${drawn(0)}]`);
  },
  // The review's pauses pass at once here (`skip`).
  now: () => Date.now() + skip,
  service: () => {},
  log: { info: (m) => showLog && console.log(`    (log) ${m}`), warn: (m) => console.warn(`    (warn) ${m}`) },
});
let skip = 0;

// Board banter (no Stockfish), as on stream; each move counts as 30 seconds of game time.
let gameTime = 0;
const banter = new BoardBanter({
  state: () => state,
  settings: defaultExplain,
  speak: (req) => {
    said.push(req);
    return true;
  },
  log: { info: () => {} },
  now: () => gameTime,
});
banter.sync();

async function settle() {
  explainer.sync();
  while (!explainer.idle()) {
    await new Promise((r) => setTimeout(r, 20));
    explainer.sync();
  }
}

console.log(`Stockfish at ${enginePath}, ${config.EXPLAINER_MOVETIME_MS} ms a position. Trixie plays ${trixie}.\n`);
await settle();
for (const san of moves) {
  let m;
  try {
    m = board.move(san);
  } catch {
    console.error(`\n${san} isn't a legal move here (after ${board.history().join(" ") || "the start"}). Stopping.`);
    break;
  }
  view.moves = board.history();
  view.fen = board.fen();
  view.turn = board.turn() === "w" ? "white" : "black";
  view.lastMove = `${m.from}${m.to}${m.promotion ?? ""}`;
  gameTime += 30_000;
  banter.sync();
  await settle();
  const n = board.history().length;
  console.log(`${n % 2 === 1 ? `${Math.ceil(n / 2)}.` : "   ..."} ${m.san}`);
  for (const line of said.splice(0)) console.log(`    ${line.kind === "banter" ? "Banter" : "Trixie says"}: [${line.voice}] ${line.text}`);
  if (evalEvery) console.log(`    !eval → ${(await explainer.evalReply(5_000)) ?? "(old reply)"}`);
}
// The game ends: mate, a draw, or the side to move resigns.
view.status = board.isCheckmate() ? "mate" : board.isDraw() ? "draw" : "resign";
const lastMover = board.turn() === "w" ? "black" : "white";
if (view.status !== "draw") view.winner = lastMover;
await settle();
console.log(`\nAfter the game, !eval → ${(await explainer.evalReply(5_000)) ?? "(old reply)"}`);
// Her review comes a few seconds after the end, once every position is analysed: each moment on
// the board while she says it (here the waiting is skipped).
console.log("\nHer review:");
for (let i = 0; i < 400 && explainer.reviewing(); i++) {
  await settle();
  for (const line of said.splice(0)) console.log(`    ${line.kind === "review" ? "Trixie says" : "Also said"}: [${line.voice}] ${line.text}`);
  skip += 2_000;
}
for (const line of said.splice(0)) console.log(`    Trixie says: [${line.voice}] ${line.text}`);
await engine.quit();
