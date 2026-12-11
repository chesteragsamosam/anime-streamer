import { Chess } from "chess.js";
import type { Color } from "./types";
import { epd, isStandardStart } from "./openings";

/**
 * Trixie's favorite openings: lines she plays from memory, before Patricia thinks at all.
 * Each line is SAN from move 1. Only her own moves are taken from it; the opponent's moves
 * just say which way the game went. Positions are keyed like the opening names
 * (server/lichess/openings.ts), so a transposition into a known position stays in her book.
 * As soon as the opponent plays something not here, the engine takes over.
 *
 * To add a favorite: add an entry. repertoire.test.ts checks every line is legal.
 */
export interface RepertoireOpening {
  /** What she calls it (logs; her lines say it in their own words). */
  name: string;
  /** The side she plays it with. */
  color: Color;
  /** SAN from move 1 to the position that means "she's in it": her line for it fires there. */
  signature: string;
  /** The dialogue trigger said at the signature (shared/dialogue.ts), once a game. */
  trigger: string;
  /** SAN lines from move 1. Where lines branch on her move, she picks one of them at random. */
  lines: string[];
}

const MORRA = "e4 c5 d4 cxd4 c3";
const ALIEN = "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 h6 Nxf7";

export const REPERTOIRE: RepertoireOpening[] = [
  {
    name: "Smith-Morra Gambit",
    color: "white",
    signature: MORRA,
    trigger: "trixie_smith_morra",
    lines: [
      // Accepted, Classical setup: Nc6 + d6 + e6, the main line.
      `${MORRA} dxc3 Nxc3 Nc6 Nf3 d6 Bc4 e6 O-O Nf6 Qe2 Be7 Rd1`,
      // Same position by another move order.
      `${MORRA} dxc3 Nxc3 d6 Nf3 Nc6`,
      // Accepted, ...e6 setups (Paulsen, Taimanov).
      `${MORRA} dxc3 Nxc3 e6 Nf3 Nc6 Bc4 a6 O-O`,
      // Siberian: the book stops after 8.Qe2 so the engine answers 8...Ng4 (9.h3?? Nd4! is the trap).
      `${MORRA} dxc3 Nxc3 Nc6 Nf3 e6 Bc4 Qc7 O-O Nf6 Qe2`,
      `${MORRA} dxc3 Nxc3 Nc6 Nf3 e6 Bc4 a6 O-O`,
      // Accepted, Fianchetto.
      `${MORRA} dxc3 Nxc3 g6 Nf3 Bg7 Bc4`,
      // Declined.
      `${MORRA} d3 Bxd3`,
      `${MORRA} Nf6 e5 Nd5 Nf3`,
      `${MORRA} d5 exd5 Qxd5 cxd4`,
      `${MORRA} e5 Nf3`,
    ],
  },
  {
    // Against the Caro-Kann: 5.Ng5 invites 5...h6, and then the knight goes in on f7. A speculative
    // sacrifice, not sound against best play. Her book ends with 6.Nxf7; Patricia plays on from there.
    // Any other 5th move (5...e6, 5...g6, 5...Bf5…) and Patricia takes over at once.
    name: "Alien Gambit",
    color: "white",
    signature: ALIEN,
    trigger: "trixie_alien_gambit",
    lines: [ALIEN],
  },
];

export interface BookMove {
  uci: string;
  /** The opening it belongs to. */
  opening: string;
}

export interface Signature {
  name: string;
  trigger: string;
}

interface Index {
  /** Position → her candidate moves there (UCI), with the opening each comes from. */
  moves: Map<string, BookMove[]>;
  /** Position → the opening it's the signature of. */
  signatures: Map<string, Signature>;
}

const uciOf = (m: { from: string; to: string; promotion?: string }) => `${m.from}${m.to}${m.promotion ?? ""}`;

/** Builds the lookup for a repertoire. Throws on an illegal move, naming the line. */
export function buildIndex(repertoire: readonly RepertoireOpening[]): Index {
  const moves = new Map<string, BookMove[]>();
  const signatures = new Map<string, Signature>();
  const side = (c: Color) => (c === "white" ? "w" : "b");
  for (const op of repertoire) {
    for (const line of op.lines) {
      const chess = new Chess();
      for (const san of line.split(/\s+/).filter(Boolean)) {
        const key = epd(chess.fen());
        let m;
        try {
          m = chess.move(san);
        } catch {
          throw new Error(`${op.name}: illegal move "${san}" in "${line}"`);
        }
        if (m.color !== side(op.color)) continue;
        const list = moves.get(key) ?? [];
        const uci = uciOf(m);
        if (!list.some((b) => b.uci === uci)) list.push({ uci, opening: op.name });
        moves.set(key, list);
      }
    }
    const chess = new Chess();
    for (const san of op.signature.split(/\s+/).filter(Boolean)) {
      try {
        chess.move(san);
      } catch {
        throw new Error(`${op.name}: illegal move "${san}" in its signature`);
      }
    }
    signatures.set(epd(chess.fen()), { name: op.name, trigger: op.trigger });
  }
  return { moves, signatures };
}

let index: Index | undefined;
const getIndex = () => (index ??= buildIndex(REPERTOIRE));

/** The position after `uciMoves` from the normal start, or null if a move doesn't play. */
function positionAfter(uciMoves: readonly string[]): string | null {
  const chess = new Chess();
  for (const u of uciMoves) {
    try {
      chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    } catch {
      return null;
    }
  }
  return chess.fen();
}

/**
 * Her book move in this position, or null (out of book, not her turn, not a normal start).
 * `uciMoves` are the game's moves so far; `rng` picks among several book moves.
 */
export function repertoireMove(
  uciMoves: readonly string[],
  color: Color,
  initialFen?: string,
  rng: () => number = Math.random,
): BookMove | null {
  if (!isStandardStart(initialFen)) return null;
  const fen = positionAfter(uciMoves);
  if (!fen) return null;
  const toMove = fen.split(" ")[1] === "w" ? "white" : "black";
  if (toMove !== color) return null;
  const list = getIndex().moves.get(epd(fen));
  if (!list?.length) return null;
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

/** The favorite opening this position is the signature of (name, dialogue trigger), or null. */
export function signatureOf(uciMoves: readonly string[], initialFen?: string): Signature | null {
  if (!isStandardStart(initialFen)) return null;
  const fen = positionAfter(uciMoves);
  return fen ? (getIndex().signatures.get(epd(fen)) ?? null) : null;
}
