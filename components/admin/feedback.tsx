"use client";

import { useEffect, useState } from "react";
import type { FeedbackEntry } from "@/shared/feedback";
import type { StreamSocket } from "@/lib/useStream";

/** Viewers' !feedback, while the panel is shown (the server only sends it to sockets that ask). */
function useFeedback(socket: StreamSocket): FeedbackEntry[] | null {
  const [entries, setEntries] = useState<FeedbackEntry[] | null>(null);
  useEffect(() => {
    const watch = () => socket.emit("admin:feedbackWatch", true);
    socket.on("feedback", setEntries);
    // After a reconnect the server has forgotten this socket was watching.
    socket.on("connect", watch);
    watch();
    return () => {
      socket.off("feedback", setEntries);
      socket.off("connect", watch);
      socket.emit("admin:feedbackWatch", false);
    };
  }, [socket]);
  return entries;
}

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

type Show = "open" | "done" | "all";

/** What viewers told you with !feedback, to make her a better streamer. Only you see it. */
export function FeedbackPanel({ socket }: { socket: StreamSocket }) {
  const entries = useFeedback(socket);
  const [show, setShow] = useState<Show>("open");
  const [shown, setShown] = useState(20);
  const [copied, setCopied] = useState(false);
  const [sure, setSure] = useState<string | null>(null);

  const open = entries?.filter((e) => !e.done) ?? [];
  const done = entries?.filter((e) => e.done) ?? [];
  const rows = show === "open" ? open : show === "done" ? done : (entries ?? []);

  const copyOpen = () => {
    const text = open.map((e) => `- ${e.name} (${e.platform}, ${when(e.at)}): ${e.text}`).join("\n");
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <section className="card">
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h2 className="col-head">Viewer feedback</h2>
        <span className="text-xs text-dim">from !feedback · only you see it, never her prompts</span>
        <span className="ml-auto flex gap-1">
          {(["open", "done", "all"] as const).map((s) => (
            <button key={s} className={`btn btn-sm ${show === s ? "btn-primary" : "btn-quiet"}`} onClick={() => setShow(s)}>
              {s === "open" ? `New (${open.length})` : s === "done" ? `Done (${done.length})` : "All"}
            </button>
          ))}
        </span>
      </div>
      {!entries ? (
        <p className="text-sm text-dim">Loading feedback…</p>
      ) : rows.length ? (
        <>
          <ul>
            {rows.slice(0, shown).map((e) => (
              <li key={e.id} className="border-t border-line py-2.5 first:border-t-0 first:pt-0">
                <div className="mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="font-bold">{e.name}</span>
                  <span className="text-dim">
                    · {e.platform === "youtube" ? "YouTube" : "Twitch"} · {when(e.at)}
                  </span>
                  <span className="ml-auto flex gap-1">
                    <button className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:feedbackEdit", { type: "done", id: e.id, done: !e.done })}>
                      {e.done ? "Not done" : "Done"}
                    </button>
                    {sure === e.id ? (
                      <button
                        className="btn btn-sm bg-danger text-white"
                        onClick={() => {
                          socket.emit("admin:feedbackEdit", { type: "delete", id: e.id });
                          setSure(null);
                        }}
                      >
                        Delete for good
                      </button>
                    ) : (
                      <button className="btn btn-quiet btn-sm" onClick={() => setSure(e.id)}>
                        Delete
                      </button>
                    )}
                  </span>
                </div>
                <p className={`whitespace-pre-wrap break-words text-sm ${e.done ? "text-dim line-through" : ""}`}>{e.text}</p>
              </li>
            ))}
          </ul>
          {rows.length > shown && (
            <button className="btn btn-quiet btn-sm mt-2" onClick={() => setShown(shown + 20)}>
              Show older
            </button>
          )}
        </>
      ) : (
        <p className="text-sm text-dim">
          {show === "done" ? "Nothing marked done yet." : "Nothing yet. Viewers can type !feedback <idea> in chat (also !suggest or !idea)."}
        </p>
      )}
      {(open.length > 0 || done.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          {open.length > 0 && (
            <button className="btn btn-quiet btn-sm" onClick={copyOpen}>
              {copied ? "Copied" : `Copy new (${open.length})`}
            </button>
          )}
          {done.length > 0 && (
            <button className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:feedbackEdit", { type: "clearDone" })}>
              Clear done ({done.length})
            </button>
          )}
        </div>
      )}
    </section>
  );
}
