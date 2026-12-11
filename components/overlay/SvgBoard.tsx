"use client";

/**
 * The board as one SVG on an 8×8 grid of user units: squares, highlights, coordinates and pieces
 * all scale together, so they stay lined up at any size, zoom or display scaling. View-only. Pieces
 * are the cburnett set (Lichess's default); a moved piece slides, a captured one fades out.
 * For her after-game review it also draws arrows (the move played, a better one) and rings around
 * the squares she's talking about.
 */

import { useEffect, useId, useMemo, useRef } from "react";
import { CBURNETT } from "./cburnett";
import type { BoardArrow } from "@/shared/types";
import { isLight, kingSquare, lastMoveSquares, matchPieces, readFen, squareAt, squareXY, type Placed, type Side } from "@/shared/board-svg";

const LIGHT = "var(--color-hair)";
const DARK = "var(--color-tip)";
const LAST_MOVE = "rgba(31, 111, 184, 0.42)";
const SLIDE = "transform 250ms ease";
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

export function SvgBoard({
  fen,
  orientation,
  lastMove,
  check = false,
  arrows = [],
  marks = [],
  size,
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
}) {
  const glow = useId();
  const prev = useRef<Placed[]>([]);
  const count = useRef(0);
  const board = useMemo(() => readFen(fen), [fen]);
  const { pieces, gone } = useMemo(() => matchPieces(prev.current, board, () => `p${++count.current}`), [board]);
  useEffect(() => {
    prev.current = pieces;
  }, [pieces]);

  const kingInCheck = check ? kingSquare(board, check) : undefined;
  const at = (sq: string) => squareXY(sq, orientation);
  const place = (sq: string) => {
    const [x, y] = at(sq);
    return `translate(${x}px, ${y}px)`;
  };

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
        <rect width={8} height={8} fill={LIGHT} />
        {GRID.flatMap((y) =>
          GRID.filter((x) => (x + y) % 2 === 1).map((x) => <rect key={`${x}${y}`} x={x} y={y} width={1} height={1} fill={DARK} shapeRendering="crispEdges" />),
        )}

        {lastMoveSquares(lastMove).map((sq) => {
          const [x, y] = at(sq);
          return <rect key={`lm${sq}`} x={x} y={y} width={1} height={1} fill={LAST_MOVE} shapeRendering="crispEdges" />;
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
        <g fontSize={0.19} fontWeight={700}>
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
        </g>

        {/* Pieces. A new orientation redraws them in place instead of sliding across the board. */}
        <g key={orientation}>
          {gone.map((p) => (
            <image key={p.id} href={CBURNETT[p.color + p.role]} width={1} height={1} className="piece-gone" style={{ transform: place(p.square) }} />
          ))}
          {pieces.map((p) => (
            <image key={p.id} href={CBURNETT[p.color + p.role]} width={1} height={1} style={{ transform: place(p.square), transition: SLIDE }} />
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
