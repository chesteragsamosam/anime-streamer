"use client";

import { useEffect, useRef, useState } from "react";

/** The real /overlay page, scaled to fit, so you see exactly what OBS sees. */
export function Preview({ flush = false }: { flush?: boolean } = {}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / 1920));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={box}
      className={`relative w-full overflow-hidden ${flush ? "" : "rounded-[1.0625rem] border border-navy-line"}`}
      style={{
        height: 1080 * scale,
        // Checker pattern shows which parts of the overlay are transparent.
        backgroundColor: "#0B1F44",
        backgroundImage:
          "linear-gradient(45deg, #112A55 25%, transparent 25%), linear-gradient(-45deg, #112A55 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #112A55 75%), linear-gradient(-45deg, transparent 75%, #112A55 75%)",
        backgroundSize: "24px 24px",
        backgroundPosition: "0 0, 0 12px, 12px -12px, -12px 0",
      }}
    >
      <iframe
        src="/overlay?preview=1"
        title="Overlay preview"
        className="absolute left-0 top-0 origin-top-left border-0"
        style={{ width: 1920, height: 1080, transform: `scale(${scale})` }}
      />
    </div>
  );
}

type Corner = "tl" | "tr" | "bl" | "br";
type Size = "s" | "m" | "l";
type PipPrefs = { corner: Corner; size: Size; open: boolean };

const SIZES: Record<Size, number> = { s: 320, m: 480, l: 720 };
const DEFAULT_PREFS: PipPrefs = { corner: "br", size: "m", open: true };
const PREFS_KEY = "trixie.pip";
const GAP = 16;
/** Top corners sit below the sticky header. */
const TOP_GAP = 96;

function usePipPrefs(): [PipPrefs, (p: Partial<PipPrefs>) => void] {
  const [prefs, setPrefs] = useState<PipPrefs>(DEFAULT_PREFS);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<PipPrefs> | null;
      if (saved) setPrefs((p) => ({ ...p, ...saved }));
    } catch {
      /* bad saved prefs: keep defaults */
    }
  }, []);
  const update = (patch: Partial<PipPrefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      return next;
    });
  return [prefs, update];
}

const cornerStyle = (c: Corner) => ({
  [c[0] === "t" ? "top" : "bottom"]: c[0] === "t" ? TOP_GAP : GAP,
  [c[1] === "l" ? "left" : "right"]: GAP,
});

/**
 * The stream output as a floating picture-in-picture window, on every tab and
 * whatever the scroll. Drag the title bar to move it (it snaps to the nearest corner);
 * S / M / L resize it; – tucks it away. Choices are remembered.
 */
export function FloatingPreview() {
  const [prefs, update] = usePipPrefs();
  const box = useRef<HTMLDivElement>(null);
  const grab = useRef<{ dx: number; dy: number } | null>(null);
  const [drag, setDrag] = useState<{ left: number; top: number } | null>(null);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setHeight(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, [prefs.open]);

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button") || !box.current) return;
    const r = box.current.getBoundingClientRect();
    grab.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ left: r.left, top: r.top });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!grab.current) return;
    setDrag({ left: e.clientX - grab.current.dx, top: e.clientY - grab.current.dy });
  };
  const onPointerUp = () => {
    if (!grab.current || !box.current) return;
    grab.current = null;
    const r = box.current.getBoundingClientRect();
    const top = r.top + r.height / 2 < window.innerHeight / 2;
    const left = r.left + r.width / 2 < window.innerWidth / 2;
    update({ corner: `${top ? "t" : "b"}${left ? "l" : "r"}` as Corner });
    setDrag(null);
  };

  // Keeps the end of the page reachable when the window sits in a bottom corner.
  const spacer = prefs.open && prefs.corner[0] === "b" ? height + GAP : 0;

  if (!prefs.open) {
    return (
      <button
        className="pill fixed z-30 !h-9 border border-line-strong !bg-white shadow-lg hover:!bg-cloud"
        style={cornerStyle(prefs.corner)}
        onClick={() => update({ open: true })}
      >
        <span className="h-2 w-2 rounded-full bg-cyan" />
        Show stream preview
      </button>
    );
  }

  return (
    <>
      <div aria-hidden style={{ height: spacer }} />
      <div
        ref={box}
        className="fixed z-30 overflow-hidden rounded-2xl border border-navy-line bg-navy shadow-2xl"
        style={{
          width: `min(${SIZES[prefs.size]}px, calc(100vw - ${GAP * 2}px))`,
          ...(drag ? { left: drag.left, top: drag.top } : cornerStyle(prefs.corner)),
        }}
      >
        <div
          className={`flex select-none items-center gap-2 px-3 py-1.5 text-xs font-semibold text-haze ${drag ? "cursor-grabbing" : "cursor-grab"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          title="Drag to move"
        >
          <span className="h-2 w-2 rounded-full bg-cyan" style={{ boxShadow: "0 0 6px #12B8E8" }} />
          <span className="truncate">Stream output · muted</span>
          <span className="ml-auto flex items-center gap-0.5">
            {(["s", "m", "l"] as Size[]).map((s) => (
              <button
                key={s}
                className={`grid h-6 w-6 place-items-center rounded-md uppercase ${prefs.size === s ? "bg-navy-3 text-white" : "hover:bg-navy-2 hover:text-white"}`}
                onClick={() => update({ size: s })}
                aria-label={`${s === "s" ? "Small" : s === "m" ? "Medium" : "Large"} preview`}
                aria-pressed={prefs.size === s}
              >
                {s}
              </button>
            ))}
            <button
              className="ml-1 grid h-6 w-6 place-items-center rounded-md text-base leading-none hover:bg-navy-2 hover:text-white"
              onClick={() => update({ open: false })}
              aria-label="Hide stream preview"
              title="Hide"
            >
              –
            </button>
          </span>
        </div>
        {/* Clicks go nowhere in the preview, and a drag over it must not get lost in the iframe. */}
        <div className="pointer-events-none">
          <Preview flush />
        </div>
      </div>
    </>
  );
}
