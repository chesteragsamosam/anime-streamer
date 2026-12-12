import { Chess, type Square } from "chess.js";
import type { BanterMode, Emotion, ExplainSettings, GameView, StreamState } from "../../shared/types";
import type { SpeakRequest } from "./explainer";
import { bishopPair } from "./features";
import type { Side } from "./judge";
import { pawnStructure } from "./positional";

/**
 * Live banter about the board: what the move just played changed, the way a streamer would say it
 * ("doubled pawns? they keep each other company"). Only facts anyone watching can see on the board
 * after a move that was already played, never from Stockfish, never a threat, a target, a plan or
 * a move (fair play). It works with or without Stockfish.
 */

export type BanterTopic = "pawns" | "bishops" | "rooks";

export interface BanterMoment {
  topic: BanterTopic;
  /** Trixie's own pieces or pawns. */
  own: boolean;
  text: string;
  voice: string;
  emotion: Emotion;
}

/** Lines per moment, hers first and her opponent's second. No squares, no moves: nothing to point the way. */
const LINES: Record<string, [string[], string[]]> = {
  doubled: [
    ["Doubled pawnies? Fine. They keep each other company.", "Okay, doubled pawnies. It's a style choice.", "My pawnies are stacking up. Cozy."],
    ["Doubled pawnies for you! Cute.", "Ooh, your pawnies are doubled. Love that for you.", "Your pawnies are stacking up. How sweet."],
  ],
  isolated: [
    ["Aw, one of my pawnies is all alone now. Stay strong, little guy.", "Lonely pawnie on my side. I'll visit it later."],
    ["One of your pawnies is all alone now. Poor thing.", "Aw, you've got a lonely pawnie. Should I send it a card?"],
  ],
  bishops: [
    ["I've got the bishop pair now. Two bishops, double the sparkle.", "The bishop pair is mine. Very elegant of me."],
    ["You've got the bishop pair now. Fine, enjoy them.", "Okay, the bishop pair goes to you. I'm not jealous. Much."],
  ],
  rooks: [
    ["My rook just moved onto an open file. Comfy.", "Rook on an open file. Classic Trixie."],
    ["Your rook found an open file. Fancy.", "Rook on an open file, look at you."],
  ],
};
const VOICE: Record<string, [[string, Emotion], [string, Emotion]]> = {
  doubled: [["sighs", "sad"], ["mischievously", "smug"]],
  isolated: [["sighs", "sad"], ["mischievously", "smug"]],
  bishops: [["cheerfully", "happy"], ["curious", "thinking"]],
  rooks: [["cheerfully", "happy"], ["curious", "thinking"]],
};

/** Every line she may say (tests check them against the fair-play rules). */
export const BANTER_LINES = Object.values(LINES).flatMap(([a, b]) => [...a, ...b]);

const sideOf = (c: string): Side => (c === "w" ? "white" : "black");

/**
 * What the move from `fenBefore` (UCI `uci`) changed that's worth a word, most interesting first.
 * `trixie`: her colour. `seed` picks the wording.
 */
export function boardMoment(fenBefore: string, uci: string, trixie: Side, seed: number, topics: Record<BanterTopic, boolean>): BanterMoment | null {
  let chess: Chess;
  let move;
  try {
    chess = new Chess(fenBefore);
    move = chess.move({ from: uci.slice(0, 2) as Square, to: uci.slice(2, 4) as Square, promotion: uci[4] });
  } catch {
    return null;
  }
  const fenAfter = chess.fen();
  const mover = sideOf(move.color);
  const pick = (kind: string, side: Side, topic: BanterTopic): BanterMoment => {
    const own = side === trixie;
    const lines = LINES[kind][own ? 0 : 1];
    const [voice, emotion] = VOICE[kind][own ? 0 : 1];
    return { topic, own, text: lines[seed % lines.length], voice, emotion };
  };

  if (topics.bishops) {
    const before = bishopPair(fenBefore);
    const after = bishopPair(fenAfter);
    if (after && after !== before) return pick("bishops", after, "bishops");
  }
  if (topics.pawns) {
    for (const side of [mover === "white" ? "black" : "white", mover] as Side[]) {
      const b = pawnStructure(fenBefore, side);
      const a = pawnStructure(fenAfter, side);
      if (a.doubled.some((f) => !b.doubled.includes(f))) return pick("doubled", side, "pawns");
      const isoBefore = new Set(b.isolated.map((s) => s[0]));
      if (a.isolated.some((s) => !isoBefore.has(s[0]))) return pick("isolated", side, "pawns");
    }
  }
  if (topics.rooks && move.piece === "r" && move.from[0] !== move.to[0]) {
    const file = move.to[0];
    const pawnOnFile = chess.board().some((row) => row.some((p) => p?.type === "p" && p.square[0] === file));
    if (!pawnOnFile) return pick("rooks", mover, "rooks");
  }
  return null;
}

/** At least this many moves (plies) and this long (ms) between two banter lines. */
export const BANTER_GAP: Record<Exclude<BanterMode, "off">, { plies: number; ms: number }> = {
  rare: { plies: 16, ms: 180_000 },
  sometimes: { plies: 8, ms: 75_000 },
  often: { plies: 4, ms: 30_000 },
};

export interface BanterDeps {
  state(): StreamState;
  settings(): ExplainSettings;
  /** Says the line as written, only if she's quiet. False when it won't be said. */
  speak(line: SpeakRequest): boolean;
  log: { info(msg: string): void };
  now?: () => number;
}

const isLive = (g: GameView) => g.status === "started";

export class BoardBanter {
  private gameId: string | null = null;
  /** Moves already looked at. */
  private seen = 0;
  private lastPly = -Infinity;
  private lastAt = -Infinity;

  constructor(private readonly deps: BanterDeps) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  /** Every state change: a word about the newest move, if it changed something and it's time. */
  sync(): void {
    const g = this.deps.state().game;
    if (!g) return;
    if (g.id !== this.gameId) {
      this.gameId = g.id;
      this.seen = g.moves.length;
      this.lastPly = -Infinity;
      this.lastAt = -Infinity;
      return;
    }
    const moves = g.moves.length;
    if (moves <= this.seen) {
      this.seen = moves;
      return;
    }
    this.seen = moves;
    const s = this.deps.settings();
    const st = this.deps.state();
    if (!isLive(g) || s.banter === "off" || st.brain.settings.ownTalk === "off" || st.moveComments === "off") return;
    const gap = BANTER_GAP[s.banter];
    if (moves - this.lastPly < gap.plies || this.now() - this.lastAt < gap.ms) return;

    // The newest move only, from the position before it.
    const chess = new Chess(g.initialFen && g.initialFen !== "startpos" ? g.initialFen : undefined);
    let before = chess.fen();
    let uci = "";
    try {
      for (const san of g.moves) {
        before = chess.fen();
        const m = chess.move(san);
        uci = `${m.from}${m.to}${m.promotion ?? ""}`;
      }
    } catch {
      return;
    }
    const moment = boardMoment(before, uci, g.trixieColor, moves, { pawns: s.banterPawns, bishops: s.banterBishops, rooks: s.banterRooks });
    if (!moment) return;
    const said = this.deps.speak({ id: `banter_${g.id}_${moves}`, text: moment.text, voice: moment.voice, emotion: moment.emotion, writer: "scripted", kind: "banter" });
    if (!said) return;
    this.lastPly = moves;
    this.lastAt = this.now();
    this.deps.log.info(`Board banter (${moment.topic}): “${moment.text}”`);
  }
}
