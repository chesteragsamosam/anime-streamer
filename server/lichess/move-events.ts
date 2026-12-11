import { Chess, type Color as ChessColor, type PieceSymbol, type Square } from "chess.js";
import type { LastMove } from "./game-state";
import { isSpecial, moveKind, type MoveEvent } from "./move-comments";
import type { Color } from "./types";

/**
 * What a move did, for her comment on it: captures, attacks on pieces, forks, checks, a pawn
 * about to promote, rooks connecting, a fianchetto, castling… Pure, from the position before
 * the move. Most important first; the plain "knight moved" comes last, so there is always
 * something to say. "my_…" is about Trixie's side, "opponent_…" about her opponent's.
 */

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME: Record<PieceSymbol, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
/** Pieces whose being attacked is worth a word, most valuable first (the king gets "check"). */
const TARGETS: PieceSymbol[] = ["q", "r", "b", "n"];
/** Bishop home square → its fianchetto square. */
const FIANCHETTO: Record<ChessColor, Record<string, string>> = {
  w: { c1: "b2", f1: "g2" },
  b: { c8: "b7", f8: "g7" },
};
/** A fianchetto is an opening idea: after this move number it's just a bishop move. */
const OPENING_MOVES = 12;

const other = (c: ChessColor): ChessColor => (c === "w" ? "b" : "w");
const square = (f: number, r: number) => `${"abcdefgh"[f]}${r + 1}` as Square;

/** The lines each long-range piece moves along (file/rank steps). */
const DIAGONAL: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const STRAIGHT: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const RAYS: Partial<Record<PieceSymbol, [number, number][]>> = { b: DIAGONAL, r: STRAIGHT, q: [...DIAGONAL, ...STRAIGHT] };

/**
 * Pins and skewers made by the piece on `from` (it belongs to `us`; the other side is to move).
 * Along each of its lines: the first piece it meets is the opponent's, and right behind it is
 * another of theirs.
 * - Skewer: the front piece is worth more (or is the king); once it steps aside, the one behind
 *   is lost (worth more than the attacker, or undefended).
 * - Pin: the front piece (not a pawn) is worth less and can't move without exposing the king,
 *   or something worth more than the attacker.
 * Neither counts when the front piece can simply take the attacker without losing out.
 */
function lineTactics(chess: Chess, from: Square, us: ChessColor): { pin: boolean; skewer: boolean } {
  const found = { pin: false, skewer: false };
  const attacker = chess.get(from);
  if (!attacker) return found;
  const them = other(us);
  const f0 = from.charCodeAt(0) - 97;
  const r0 = Number(from[1]) - 1;
  for (const [df, dr] of RAYS[attacker.type] ?? []) {
    let front: { square: Square; type: PieceSymbol } | null = null;
    let back: { square: Square; type: PieceSymbol } | null = null;
    for (let f = f0 + df, r = r0 + dr; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) {
      const p = chess.get(square(f, r));
      if (!p) continue;
      if (p.color !== them) break;
      if (!front) {
        front = { square: square(f, r), type: p.type };
        continue;
      }
      back = { square: square(f, r), type: p.type };
      break;
    }
    if (!front || !back) continue;
    const takes = chess.moves({ square: front.square, verbose: true }).some((m) => m.to === from);
    const takesSafely =
      takes && (front.type === "k" || chess.attackers(from, us).length === 0 || VALUE[attacker.type] >= VALUE[front.type]);
    if (takesSafely) continue;
    if (VALUE[front.type] > VALUE[back.type]) {
      if (TARGETS.includes(back.type) && (VALUE[back.type] > VALUE[attacker.type] || chess.attackers(back.square, them).length === 0)) {
        found.skewer = true;
      }
    } else if (VALUE[front.type] < VALUE[back.type] && TARGETS.includes(front.type)) {
      if (back.type === "k" || VALUE[back.type] > VALUE[attacker.type]) found.pin = true;
    }
  }
  return found;
}

function piecesOf(chess: Chess, color: ChessColor) {
  return chess.board().flat().filter((p): p is NonNullable<typeof p> => p !== null && p.color === color);
}

/** Attacked and worth taking: nothing defends it, or the cheapest attacker is worth less. */
function inDanger(chess: Chess, square: Square, type: PieceSymbol, owner: ChessColor) {
  const attackers = chess.attackers(square, other(owner));
  if (attackers.length === 0) return false;
  const cheapest = Math.min(...attackers.map((sq) => VALUE[chess.get(sq)?.type ?? "k"]));
  return cheapest < VALUE[type] || chess.attackers(square, owner).length === 0;
}

/** `owner`'s queens, rooks, bishops and knights in danger, as "square:type". */
function threatened(chess: Chess, owner: ChessColor): Set<string> {
  const out = new Set<string>();
  for (const p of piecesOf(chess, owner)) {
    if (TARGETS.includes(p.type) && inDanger(chess, p.square, p.type, owner)) out.add(`${p.square}:${p.type}`);
  }
  return out;
}

/** Two rooks of one side on a file or rank with nothing between them: they defend each other. */
function rooksConnected(chess: Chess, color: ChessColor): boolean {
  const rooks = piecesOf(chess, color).filter((p) => p.type === "r").map((p) => p.square);
  const at = (f: number, r: number) => chess.get(`${"abcdefgh"[f]}${r + 1}` as Square);
  for (let i = 0; i < rooks.length; i++) {
    for (let j = i + 1; j < rooks.length; j++) {
      const [f1, r1] = [rooks[i].charCodeAt(0) - 97, Number(rooks[i][1]) - 1];
      const [f2, r2] = [rooks[j].charCodeAt(0) - 97, Number(rooks[j][1]) - 1];
      if (f1 !== f2 && r1 !== r2) continue;
      const df = Math.sign(f2 - f1);
      const dr = Math.sign(r2 - r1);
      let clear = true;
      for (let f = f1 + df, r = r1 + dr; f !== f2 || r !== r2; f += df, r += dr) {
        if (at(f, r)) {
          clear = false;
          break;
        }
      }
      if (clear) return true;
    }
  }
  return false;
}

/**
 * Everything worth a comment about `move`, played from the position `before`, most important
 * first. `previous` is the move before it (to tell a queen trade from a queen won).
 */
export function moveEvents(before: string, move: LastMove, trixie: Color, previous?: LastMove): MoveEvent[] {
  const kind = moveKind(move);
  const mine = move.color === trixie;
  const side = mine ? "my" : "opponent";
  const otherSide = mine ? "opponent" : "my";
  const kindEvent: MoveEvent = { trigger: `${side}_${kind}`, special: isSpecial(kind) };

  let start: Chess;
  let after: Chess;
  try {
    start = new Chess(before);
    after = new Chess(before);
    after.move({ from: move.from, to: move.to, promotion: move.promotion });
  } catch {
    return [kindEvent];
  }
  const us: ChessColor = move.color === "white" ? "w" : "b";
  const them = other(us);
  const events: MoveEvent[] = [];
  const add = (trigger: string, special: boolean) => events.push({ trigger, special });

  // Taking the queen beats everything; taking back the queen is a trade.
  if (move.captured === "q") {
    if (previous?.captured === "q" && previous.color !== move.color) add("queens_traded", true);
    else add(`${side}_takes_queen`, true);
  }
  if (kind === "promotion" || kind === "underpromotion") events.push(kindEvent);

  // Two pieces giving check at once, or a check from a piece that didn't move (castling's
  // rook check isn't "discovered": the rook moved too).
  const theirKing = piecesOf(after, them).find((p) => p.type === "k");
  const checkers = after.inCheck() && theirKing ? after.attackers(theirKing.square, us) : [];
  const castled = kind === "castle_short" || kind === "castle_long";
  if (checkers.length >= 2) add(`${side}_double_check`, true);

  // A fork: the piece that moved hits two things at once (the king counts, through check).
  // King and queen together is a royal fork; a knight's fork gets its own lines.
  const mover = after.get(move.to as Square);
  let pinSkewer = { pin: false, skewer: false };
  if (mover) {
    const hits = piecesOf(after, them).filter((p) => {
      if (!after.attackers(p.square, us).includes(move.to as Square)) return false;
      if (p.type === "k") return true;
      return TARGETS.includes(p.type) && (VALUE[p.type] > VALUE[mover.type] || inDanger(after, p.square, p.type, them));
    });
    if (hits.length >= 2 && hits.some((p) => p.type !== "k")) {
      if (hits.some((p) => p.type === "k") && hits.some((p) => p.type === "q")) add(`${side}_royal_fork`, true);
      if (mover.type === "n") add(`${side}_knight_fork`, true);
      add(`${side}_fork`, true);
    }
    pinSkewer = lineTactics(after, move.to as Square, us);
  }
  if (checkers.length === 1 && !castled && checkers[0] !== move.to) add(`${side}_discovered_check`, true);
  if (pinSkewer.skewer) add(`${side}_skewer`, true);
  if (pinSkewer.pin) add(`${side}_pin`, true);

  if (move.san.includes("+")) add(`${otherSide}_king_in_check`, true);

  // Pieces newly in danger after this move, most valuable first.
  const was = threatened(start, them);
  const fresh = [...threatened(after, them)].filter((t) => !was.has(t)).map((t) => t.split(":")[1] as PieceSymbol);
  const newThreats = TARGETS.filter((t) => fresh.includes(t));
  if (newThreats[0] === "q") add(`${otherSide}_queen_threatened`, true);

  if (kind === "en_passant") events.push(kindEvent);
  const promotionRank = move.color === "white" ? "7" : "2";
  if (move.piece === "p" && !move.promotion && move.to[1] === promotionRank) add(`${side}_pawn_near_promotion`, true);
  if (move.captured) add(`${side}_${NAME[move.piece as PieceSymbol] ?? "pawn"}_captures`, false);
  const lesser = newThreats.find((t) => t !== "q");
  if (lesser) add(`${otherSide}_${NAME[lesser]}_threatened`, false);
  if (castled) events.push(kindEvent);

  const moveNumber = Number(before.split(" ")[5]) || 1;
  if (move.piece === "b" && FIANCHETTO[us][move.from] === move.to && moveNumber <= OPENING_MOVES) add(`${side}_fianchetto`, false);
  if (!rooksConnected(start, us) && rooksConnected(after, us)) add(`${side}_rook_battery`, false);

  if (!events.includes(kindEvent)) events.push(kindEvent);
  return events;
}
