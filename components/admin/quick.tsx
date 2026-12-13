"use client";

import { useEffect, useRef, useState } from "react";
import type { StreamState } from "@/shared/types";
import { QUICK_ACTIONS, type QuickAction, type QuickResult } from "@/shared/quick";
import type { StreamSocket } from "@/lib/useStream";
import { Hint } from "./Hint";

/** Without an answer from the server by then, the button works again. */
const ACK_MS = 8_000;

/**
 * Quick lines: one click for what matters while she's live (shared/quick.ts). Each picks a fresh
 * library line (instant and free once voiced) or answers chat, and plays next, right after the
 * line she's saying.
 */
export function QuickPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const [busy, setBusy] = useState<QuickAction | null>(null);
  const [last, setLast] = useState<{ action: QuickAction; result: QuickResult } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waiting = state.brain.waiting ?? 0;
  const twitchActive = state.services.twitch.state !== "off";

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const press = (action: QuickAction) => {
    setBusy(action);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setBusy(null), ACK_MS);
    socket.emit("admin:quick", action, (result) => {
      if (timer.current) clearTimeout(timer.current);
      setBusy(null);
      setLast({ action, result });
    });
  };

  return (
    <section className="card">
      <h2 className="col-head mb-3">
        Quick lines<Hint>Plays next, right after the line she&rsquo;s saying. Hover a button for what it does.</Hint>
      </h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-8">
        {QUICK_ACTIONS.map((a) => {
          const reply = a.id === "reply";
          const label = a.id === "follow" && !twitchActive ? "Remind to subscribe" : a.label;
          const hint = a.id === "follow" && !twitchActive ? "Asks viewers to subscribe" : a.hint;
          return (
            <button
              key={a.id}
              title={hint}
              disabled={busy === a.id}
              className={`btn !h-auto min-h-14 flex-col !gap-0 !rounded-2xl !px-3 py-2 text-center leading-tight ${reply ? "btn-primary" : "btn-quiet"}`}
              onClick={() => press(a.id)}
            >
              <span>{busy === a.id ? "…" : label}</span>
              {reply && (
                <span className={`mt-0.5 text-[11px] font-semibold ${waiting ? "text-white/90" : "text-white/70"}`}>
                  {waiting ? `${waiting} waiting` : "all answered"}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {last && <QuickFeedback last={last} autoApprove={state.autoApprove} twitchActive={twitchActive} />}
    </section>
  );
}

function QuickFeedback({ last, autoApprove, twitchActive }: { last: { action: QuickAction; result: QuickResult }; autoApprove: boolean; twitchActive: boolean }) {
  const baseLabel = QUICK_ACTIONS.find((a) => a.id === last.action)?.label ?? last.action;
  const label = last.action === "follow" && !twitchActive ? "Remind to subscribe" : baseLabel;
  const r = last.result;
  if (!r.ok) {
    return (
      <p className="mt-3 text-sm text-danger" role="status">
        {label}: {r.error}
      </p>
    );
  }
  return (
    <p className="mt-3 text-sm text-mute" role="status">
      <b className="text-ink">{label}</b>
      {r.to ? (
        <>
          {" "}
          · answering <b className="text-ink">{r.to}</b> (&ldquo;{r.text}&rdquo;){" "}
          {r.writer === "brain" ? (autoApprove ? "· her brain is writing it" : "· her brain is writing it; approve it in the queue") : "· hard-coded reply"}
        </>
      ) : (
        <>
          {r.about && <> · {r.about}</>} · &ldquo;{r.text}&rdquo;
          {r.writer === "brain" && !autoApprove && " · approve it in the queue"}
        </>
      )}
    </p>
  );
}
