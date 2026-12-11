"use client";

const LIGHT = "#FFFFFF"; // hair
const DARK = "#23252A"; // jacket

/** Vertical eval bar. The bottom of the bar is the side shown at the bottom of the board. */
export function EvalBar({
  evalCp,
  mate,
  bottom,
  height,
}: {
  evalCp?: number;
  mate?: number;
  bottom: "white" | "black";
  height: number;
}) {
  const top = bottom === "white" ? "black" : "white";
  const hasMate = mate !== undefined && mate !== 0;

  // White's winning chance in [0, 1].
  let white = 0.5;
  if (hasMate) white = mate! > 0 ? 1 : 0;
  else if (evalCp !== undefined) white = 1 / (1 + Math.pow(10, -evalCp / 400));
  const bottomShare = bottom === "white" ? white : 1 - white;

  const label = hasMate ? `M${Math.abs(mate!)}` : evalCp !== undefined ? (Math.abs(evalCp) / 100).toFixed(1) : "";
  const leader: "white" | "black" = hasMate ? (mate! > 0 ? "white" : "black") : (evalCp ?? 0) >= 0 ? "white" : "black";
  const labelAtBottom = leader === bottom;

  const colorOf = (side: "white" | "black") => (side === "white" ? LIGHT : DARK);

  return (
    <div
      className="relative overflow-hidden rounded-full"
      style={{
        width: 28,
        height,
        border: "3px solid transparent",
        background: `linear-gradient(${colorOf(top)}, ${colorOf(top)}) padding-box, linear-gradient(180deg, #A9D6F8, #6CB4EE 50%, #3D97E0) border-box`,
        boxShadow: "0 0 22px rgb(108 180 238 / 50%), 0 12px 28px rgb(35 37 42 / 18%)",
      }}
    >
      <div
        className="absolute inset-x-0 bottom-0 transition-[height] duration-700 ease-brand"
        style={{
          height: `${bottomShare * 100}%`,
          background: colorOf(bottom),
          // A glowing blue edge where the two sides meet.
          boxShadow: "0 -2px 0 #6CB4EE, 0 -6px 14px rgb(108 180 238 / 80%)",
        }}
      />
      <div className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-tip" />
      {label && (
        <span
          className="absolute inset-x-0 text-center text-[11px] font-extrabold"
          style={{
            top: labelAtBottom ? undefined : 10,
            bottom: labelAtBottom ? 10 : undefined,
            // Text sits on the leader's colour, so use the opposite colour.
            color: leader === "white" ? DARK : LIGHT,
          }}
        >
          {label}
        </span>
      )}
    </div>
  );
}
