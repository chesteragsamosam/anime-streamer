"use client";

/**
 * The board as one SVG on an 8×8 grid of user units: squares, highlights, coordinates and pieces
 * all scale together, so they stay lined up at any size, zoom or display scaling. View-only. Pieces
 * are the cburnett set (Lichess's default); a moved piece slides, a captured one fades out.
 * For her after-game review it also draws arrows (the move played, a better one) and rings around
 * the squares she's talking about.
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef } from "react";
import { CBURNETT } from "./cburnett";
import type { BoardArrow } from "@/shared/types";
import { isLight, kingSquare, lastMoveSquares, matchPieces, readFen, squareAt, squareXY, type Placed, type Side } from "@/shared/board-svg";

const LIGHT = "var(--color-hair)";
const DARK = "var(--color-tip)";
/** Warm yellow: stands out on both the white and the blue squares (a blue tint vanished on the blue ones). */
const LAST_MOVE = "rgba(255, 210, 40, 0.55)";
/**
 * The slide runs through the Web Animations API after React has placed the piece, not as a CSS
 * transition: a moved piece is re-ordered last in the DOM (so it's drawn on top), and Chrome drops a
 * CSS transition on an element that moves in the DOM, so the piece used to jump instead of slide.
 */
const SLIDE_MS = 300;
const SLIDE_EASING = "cubic-bezier(0.3, 0, 0.2, 1)";
const GRID = [0, 1, 2, 3, 4, 5, 6, 7];
/** Arrow colours as on lichess.org's analysis board. */
const ARROW: Record<BoardArrow["color"], string> = {
  red: "rgba(200, 35, 30, 0.82)",
  green: "rgba(21, 120, 27, 0.82)",
  blue: "rgba(0, 48, 136, 0.82)",
};
const MARK = "rgba(255, 166, 0, 0.95)";

/** An arrow from square centre to square centre, in board units (a polygon: shaft and head). */
function arrowPoints(from: [number, number], to: [number, number]): string | null {
  const [x1, y1] = [from[0] + 0.5, from[1] + 0.5];
  const [x2, y2] = [to[0] + 0.5, to[1] + 0.5];
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 0.01) return null;
  const [dx, dy] = [(x2 - x1) / len, (y2 - y1) / len];
  const [nx, ny] = [-dy, dx];
  const shaft = 0.075;
  const head = 0.22;
  const headLen = Math.min(0.42, len * 0.6);
  const [hx, hy] = [x2 - dx * headLen, y2 - dy * headLen];
  const pts: [number, number][] = [
    [x1 + nx * shaft, y1 + ny * shaft],
    [hx + nx * shaft, hy + ny * shaft],
    [hx + nx * head, hy + ny * head],
    [x2, y2],
    [hx - nx * head, hy - ny * head],
    [hx - nx * shaft, hy - ny * shaft],
    [x1 - nx * shaft, y1 - ny * shaft],
  ];
  return pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" ");
}

/** A piece that changed square since the last position: [id, from, to]. */
type Slide = [string, string, string];

export function SvgBoard({
  fen,
  orientation,
  lastMove,
  check = false,
  arrows = [],
  marks = [],
  size,
  skin = "classic",
}: {
  fen?: string;
  orientation: Side;
  lastMove?: string;
  /** The side whose king is in check, if any. */
  check?: Side | false;
  /** Arrows over the pieces (her review: the move played in red, a better one in green). */
  arrows?: BoardArrow[];
  /** Squares ringed under the pieces (what she's talking about). */
  marks?: string[];
  size: number;
  skin?: "classic" | "neon";
}) {
  const glow = useId();
  const neon = skin === "neon";
  const prev = useRef<Placed[]>([]);
  const count = useRef(0);
  const board = useMemo(() => readFen(fen), [fen]);
  const els = useRef(new Map<string, SVGImageElement>());
  const { pieces, gone, slides } = useMemo(() => {
    const before = new Map(prev.current.map((p) => [p.id, p.square]));
    const matched = matchPieces(prev.current, board, () => `p${++count.current}`);
    const slides: Slide[] = [];
    for (const p of matched.pieces) {
      const from = before.get(p.id);
      if (from && from !== p.square) slides.push([p.id, from, p.square]);
    }
    // A move shifts one piece, or two when castling. More than that is a whole new position (the
    // overlay loading mid-game, a new game): that redraws in place rather than sweeping every piece.
    return { ...matched, slides: slides.length <= 2 ? slides : [] };
  }, [board]);
  useEffect(() => {
    prev.current = pieces;
  }, [pieces]);

  const at = (sq: string) => squareXY(sq, orientation);
  const place = (sq: string) => {
    const [x, y] = at(sq);
    return `translate(${x}px, ${y}px)`;
  };

  // Slide each moved piece from its old square to the new one. Its own style already holds the new
  // square, so when the animation ends it simply stays there. A new position first finishes any slide
  // still running, so the previous move snaps home instead of overlapping the next one.
  const placeRef = useRef(place);
  placeRef.current = place;
  const running = useRef<Animation[]>([]);
  useLayoutEffect(() => {
    for (const a of running.current) a.finish();
    running.current = [];
    for (const [id, from, to] of slides) {
      const anim = els.current.get(id)?.animate([{ transform: placeRef.current(from) }, { transform: placeRef.current(to) }], {
        duration: SLIDE_MS,
        easing: SLIDE_EASING,
      });
      if (anim) running.current.push(anim);
    }
  }, [slides]);

  const kingInCheck = check ? kingSquare(board, check) : undefined;

  return (
    <div className="trixie-board overflow-hidden rounded-[18px]" style={{ width: size, height: size }}>
      <svg viewBox="0 0 8 8" width={size} height={size} style={{ display: "block", fontFamily: "inherit" }} aria-label="Chess board">
        <defs>
          <radialGradient id={glow}>
            <stop offset="0%" stopColor="#FF0000" />
            <stop offset="25%" stopColor="#E70000" />
            <stop offset="89%" stopColor="#A90000" stopOpacity={0} />
            <stop offset="100%" stopColor="#9E0000" stopOpacity={0} />
          </radialGradient>
        </defs>

        {/* Squares: one light sheet with the dark squares on it (light square top-left). */}
        <rect width={8} height={8} fill={neon ? "#c2def3" : LIGHT} />
        {GRID.flatMap((y) =>
          GRID.filter((x) => (x + y) % 2 === 1).map((x) => <rect key={`${x}${y}`} x={x} y={y} width={1} height={1} fill={neon ? "#3c74a3" : DARK} shapeRendering="crispEdges" />),
        )}

        {lastMoveSquares(lastMove).map((sq, i) => {
          const [x, y] = at(sq);
          return <g key={`lm${sq}`} transform={`translate(${x} ${y})`}>
            <rect width={1} height={1} fill={neon ? (i === 0 ? "#65bcf4" : "#149bea") : LAST_MOVE} shapeRendering="crispEdges" />
            {neon && i === 1 && <path d="M.04 .24V.04H.24 M.76 .04H.96V.24 M.04 .76V.96H.24 M.76 .96H.96V.76" fill="none" stroke="#effcff" strokeWidth=".035" />}
          </g>;
        })}
        {kingInCheck && (() => {
          const [x, y] = at(kingInCheck);
          return <rect x={x} y={y} width={1} height={1} fill={`url(#${glow})`} />;
        })()}

        {marks.map((sq) => {
          const [x, y] = at(sq);
          return <circle key={`mk${sq}`} cx={x + 0.5} cy={y + 0.5} r={0.45} fill="rgba(255, 166, 0, 0.18)" stroke={MARK} strokeWidth={0.07} />;
        })}

        {/* Coordinates inside the edge squares, as on lichess.org: ranks top-right, files bottom-left. */}
        {!neon && <g fontSize={0.19} fontWeight={700}>
          {GRID.map((y) => {
            const sq = squareAt(7, y, orientation);
            return (
              <text key={`r${y}`} x={7.95} y={y + 0.21} textAnchor="end" fill={isLight(sq) ? "var(--color-tip-deep)" : "#FFFFFF"}>
                {sq[1]}
              </text>
            );
          })}
          {GRID.map((x) => {
            const sq = squareAt(x, 7, orientation);
            return (
              <text key={`f${x}`} x={x + 0.05} y={7.94} fill={isLight(sq) ? "var(--color-tip-deep)" : "#FFFFFF"}>
                {sq[0]}
              </text>
            );
          })}
        </g>}

        {/* Pieces. A new orientation redraws them in place instead of sliding across the board. */}
        <g key={orientation}>
          {gone.map((p) => (
            <image key={p.id} href={CBURNETT[p.color + p.role]} width={1} height={1} className="piece-gone" style={{ transform: place(p.square) }} />
          ))}
          {pieces.map((p) => (
            <image
              key={p.id}
              ref={(el) => {
                if (el) els.current.set(p.id, el);
                else els.current.delete(p.id);
              }}
              href={CBURNETT[p.color + p.role]}
              width={1}
              height={1}
              style={{ transform: place(p.square) }}
            />
          ))}
        </g>

        {arrows.map((a, i) => {
          const points = arrowPoints(at(a.from), at(a.to));
          return points ? <polygon key={`ar${i}${a.from}${a.to}`} points={points} fill={ARROW[a.color]} /> : null;
        })}
      </svg>
    </div>
  );
}
