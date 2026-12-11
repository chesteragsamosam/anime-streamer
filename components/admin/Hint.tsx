import type { ReactNode } from "react";

/**
 * A small ⓘ that shows how a setting works on hover or keyboard focus, so the panels stay short.
 * Use it next to a heading or label; the text inside can be a few sentences.
 */
export function Hint({ children, label = "How this works" }: { children: ReactNode; label?: string }) {
  return (
    <span className="group relative ml-1.5 inline-flex align-middle normal-case tracking-normal">
      <button
        type="button"
        aria-label={label}
        className="grid h-4 w-4 cursor-help place-items-center rounded-full border border-line-strong text-[10px] font-bold leading-none text-dim hover:border-accent hover:text-accent focus-visible:border-accent focus-visible:text-accent"
      >
        i
      </button>
      <span
        role="tooltip"
        className="pointer-events-none invisible absolute left-1/2 top-full z-50 mt-2 w-72 -translate-x-1/2 rounded-xl bg-navy px-3 py-2.5 text-left text-xs font-normal leading-relaxed text-white opacity-0 shadow-lg transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        {children}
      </span>
    </span>
  );
}
