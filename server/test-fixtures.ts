import { randomUUID } from "node:crypto";
import type { ChatMessage, GameView } from "../shared/types";
import { store } from "./store";
import { speechQueue } from "./speech-queue";
import { openingFor } from "./lichess/openings";
import { TEST_ID } from "./memory";

/** Fake events so the overlay layout can be checked before the real services are wired in. */

const chatters = [
  { user: "pawnstorm99", displayName: "PawnStorm99", color: "#9BE6FF" },
  { user: "knightowl", displayName: "KnightOwl", color: "#12B8E8" },
  { user: "bishop_pair", displayName: "bishop_pair", color: "#B9CCEC" },
  { user: "g_rook", displayName: "G_Rook", color: "#EEF4FF" },
];

const lines = [
  "trixie sac the queen pls",
  "is this rated?",
  "!challenge",
  "that knight is hanging lol",
  "all hail trixie 🔥",
  "what's the eval",
  "first time here, hi Trixie!",
];

const pick = <T,>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];

export function fakeChat(): ChatMessage {
  const who = pick(chatters);
  const message: ChatMessage = {
    id: `${TEST_ID}${randomUUID()}`,
    ...who,
    text: pick(lines),
    badges: Math.random() < 0.3 ? ["subscriber"] : [],
    ts: Date.now(),
  };
  store.addChat(message);
  return message;
}

export function fakeReply() {
  const message = fakeChat();
  speechQueue.enqueue({
    text: `${message.displayName}, you think Trixie can't see that? All hail Trixie! Watch and learn.`,
    emotion: "smug",
    source: "chat",
    replyTo: { id: message.id, displayName: message.displayName, text: message.text },
  });
}

export function fakeAlert() {
  const kind = pick(["follow", "sub", "raid", "challenge"] as const);
  const who = pick(chatters).displayName;
  const titles = {
    follow: `${who} followed!`,
    sub: `${who} subscribed!`,
    raid: `${who} is raiding with 42 viewers!`,
    challenge: `Challenge accepted: ${who}`,
  };
  store.alert({ kind, title: titles[kind], detail: kind === "challenge" ? "Blitz 3+2 · Rated" : undefined });
}

export function sampleGame(): GameView {
  return {
    id: "sample",
    // Italian Game, a few moves in.
    fen: "r1bq1rk1/ppp2ppp/5n2/2b1p3/4P3/2NP1N2/PPP2PPP/R1BQK2R w KQ - 0 9",
    lastMove: "e8g8",
    trixieColor: "white",
    white: { name: "Trixie_Tal", title: "BOT", rating: 1850, clockMs: 172_000 },
    black: { name: "PawnStorm99", rating: 1712, clockMs: 165_000 },
    turn: "white",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "Nc3", "Nf6", "d3", "O-O"],
    status: "started",
    speed: "blitz",
    timeControl: "3+2",
    clockLimit: { initialMs: 180_000, incrementMs: 2_000 },
    rated: true,
    opening: openingFor(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "Nc3", "Nf6", "d3", "O-O"]),
    evalCp: 35,
    // Her evaluations so far (White's side): a slip, then a comeback.
    evalHistory: [20, 35, 30, -60, -320, -150, 180, 35].map((cp, i) => ({ ply: i * 2, cp })),
    opponentInfo: { flag: "PH", games: 2318, speedGames: 1204, createdAt: Date.UTC(2019, 4, 1), vsTrixie: { wins: 1, draws: 1, losses: 1 } },
    clockAt: Date.now(),
  };
}

/** A few finished games, for checking the "This stream" panel. */
export function fakeResults() {
  const games = [
    { opponent: "KnightOwl", opponentRating: 1650, result: "win", how: "Checkmate", timeControl: "3+2", rated: true },
    { opponent: "bishop_pair", opponentRating: 1802, result: "loss", how: "On time", timeControl: "5+0", rated: false },
    { opponent: "G_Rook", opponentRating: 1498, result: "win", how: "They resigned", timeControl: "3+2", rated: true },
  ] as const;
  // "test-": her memory (server/memory.ts) leaves test items out.
  for (const g of games) store.addSessionGame({ ...g, id: `${TEST_ID}${randomUUID()}`, at: Date.now() });
}
