"use client";

import { useEffect, useMemo, useState } from "react";
import { FRIEND_LABEL, type FriendStatus, type MemoryView, type StreamDiary } from "@/shared/memory";
import type { StreamSocket } from "@/lib/useStream";
import { Hint } from "./Hint";

/** Her memory, while the Memory tab is open (the server only sends it to sockets that ask). */
export function useMemoryView(socket: StreamSocket): MemoryView | null {
  const [view, setView] = useState<MemoryView | null>(null);
  useEffect(() => {
    const watch = () => socket.emit("admin:memoryWatch", true);
    socket.on("memory", setView);
    // After a reconnect the server has forgotten this socket was watching.
    socket.on("connect", watch);
    watch();
    return () => {
      socket.off("memory", setView);
      socket.off("connect", watch);
      socket.emit("admin:memoryWatch", false);
    };
  }, [socket]);
  return view;
}

const STATUS_STYLE: Record<FriendStatus, string> = {
  longtime: "bg-[#FFF3CC] text-[#6E5200]",
  supporter: "bg-[#FDE7F3] text-[#9A1B64]",
  regular: "bg-cloud text-accent-deep",
  returning: "bg-[#E4F6EC] text-[#1C6E40]",
  new: "bg-[#E3F6FC] text-[#0A6E8E]",
};

const STATUS_ORDER: FriendStatus[] = ["longtime", "supporter", "regular", "returning", "new"];

function StatusChip({ status }: { status: FriendStatus }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${STATUS_STYLE[status]}`}>{FRIEND_LABEL[status]}</span>;
}

const dateTime = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const dateOnly = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function sinceText(ms: number, now: number) {
  const min = Math.max(0, Math.round((now - ms) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return dateOnly(ms);
}

function Loading({ title }: { title: string }) {
  return (
    <section className="card">
      <h2 className="col-head mb-2">{title}</h2>
      <p className="text-sm text-dim">Loading her memory…</p>
    </section>
  );
}

/** This stream so far, and the button that ends it for her memory. */
export function ThisStreamCard({ view, socket }: { view: MemoryView | null; socket: StreamSocket }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (!view) return <Loading title="This stream" />;
  const c = view.current;
  const active = c.games + c.messages + c.events > 0;

  const end = () => {
    setSure(false);
    setBusy(true);
    setNote(null);
    socket.timeout(60_000).emit("admin:memoryEnd", (err, res) => {
      setBusy(false);
      if (err || !res) return setNote({ ok: false, text: "No answer from the server. Check the Memory tab again in a moment." });
      if (!res.ok) return setNote({ ok: false, text: res.error });
      setNote({
        ok: true,
        text: res.diary ? (res.diary.plain ? "Saved. Gemini couldn't write it, so her diary keeps the plain facts." : "Saved. She wrote it in her diary.") : (res.note ?? "Done."),
      });
    });
  };

  return (
    <section className="card">
      <h2 className="col-head mb-3">This stream</h2>
      {active ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-dim">Since</dt>
          <dd className="font-semibold">{dateTime(c.startedAt)}</dd>
          <dt className="text-dim">Games</dt>
          <dd className="font-semibold">{c.games}</dd>
          <dt className="text-dim">Viewers in chat</dt>
          <dd className="font-semibold">
            {c.chatters} <span className="font-normal text-dim">· {plural(c.messages, "message")}</span>
          </dd>
          <dt className="text-dim">Follows, subs, gifts</dt>
          <dd className="font-semibold">{c.events}</dd>
          <dt className="text-dim">Her lines</dt>
          <dd className="font-semibold">
            {c.lines ?? 0} <span className="font-normal text-dim">· {plural(c.replies ?? 0, "chat answered", "chats answered")}</span>
          </dd>
        </dl>
      ) : (
        <p className="text-sm text-dim">Nothing yet: she starts remembering with the first chat message, game or alert.</p>
      )}
      {c.newFriends.length > 0 && (
        <p className="mt-3 text-sm">
          <span className="font-semibold">New friends: </span>
          {c.newFriends.slice(0, 12).join(", ")}
          {c.newFriends.length > 12 && <span className="text-dim"> and {c.newFriends.length - 12} more</span>}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {sure ? (
          <>
            <span className="text-sm font-semibold">End this stream for her memory?</span>
            <button className="btn btn-primary btn-sm" onClick={end}>
              Yes, end it
            </button>
            <button className="btn btn-quiet btn-sm" onClick={() => setSure(false)}>
              Not yet
            </button>
          </>
        ) : (
          <button className="btn btn-primary" disabled={busy || view.writing} onClick={() => setSure(true)}>
            {busy || view.writing ? "Writing her diary…" : "End stream & remember"}
          </button>
        )}
        <Hint>
          Gemini writes a diary entry about the stream and updates her story; today&apos;s games and record start over. A stream
          that&apos;s been quiet for 3 hours ends by itself.
        </Hint>
      </div>
      {note && <p className={`mt-2 text-sm font-semibold ${note.ok ? "text-accent" : "text-danger"}`}>{note.text}</p>}
    </section>
  );
}

/** Her story so far: Gemini rewrites it after each stream; you can too. */
export function StoryCard({ view, socket }: { view: MemoryView | null; socket: StreamSocket }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (!view) return <Loading title="Her story so far" />;
  const editing = draft !== null;
  return (
    <section className="card">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="col-head">Her story so far</h2>
        {!editing && (
          <button className="btn btn-quiet btn-sm ml-auto" onClick={() => setDraft(view.story)}>
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <>
          <textarea className="input min-h-40 resize-y text-sm" value={draft} maxLength={3000} onChange={(e) => setDraft(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                socket.emit("admin:memoryEdit", { type: "story", text: draft });
                setDraft(null);
              }}
            >
              Save
            </button>
            <button className="btn btn-quiet btn-sm" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </>
      ) : view.story ? (
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{view.story}</p>
      ) : (
        <p className="text-sm text-dim">Nothing yet. After her first stream Gemini starts it from her diary, or write how her journey began yourself.</p>
      )}
    </section>
  );
}

function DiaryEntry({ d, socket }: { d: StreamDiary; socket: StreamSocket }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const minutes = Math.max(1, Math.round((d.endedAt - d.startedAt) / 60_000));
  const length = minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
  const g = d.games;
  return (
    <li className="border-t border-line py-3 first:border-t-0 first:pt-0">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-bold">{dateTime(d.startedAt)}</span>
        <span className="text-dim">· {length}</span>
        {g.played > 0 && (
          <span className="text-dim">
            · {g.wins}W {g.losses}L {g.draws}D
          </span>
        )}
        {d.plain && <span className="rounded-full bg-cloud px-2 py-0.5 text-[11px] font-semibold text-mute">plain facts</span>}
        <span className="ml-auto flex gap-1">
          {draft === null && (
            <button className="btn btn-quiet btn-sm" onClick={() => setDraft(d.text)}>
              Edit
            </button>
          )}
          {sure ? (
            <>
              <button
                className="btn btn-sm bg-danger text-white"
                onClick={() => {
                  socket.emit("admin:memoryEdit", { type: "deleteDiary", id: d.id });
                  setSure(false);
                }}
              >
                Delete for good
              </button>
              <button className="btn btn-quiet btn-sm" onClick={() => setSure(false)}>
                Keep
              </button>
            </>
          ) : (
            <button className="btn btn-quiet btn-sm" onClick={() => setSure(true)}>
              Delete
            </button>
          )}
        </span>
      </div>
      {draft !== null ? (
        <>
          <textarea className="input min-h-28 resize-y text-sm" value={draft} maxLength={3000} onChange={(e) => setDraft(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <button
              className="btn btn-primary btn-sm"
              disabled={!draft.trim()}
              onClick={() => {
                socket.emit("admin:memoryEdit", { type: "diary", id: d.id, text: draft });
                setDraft(null);
              }}
            >
              Save
            </button>
            <button className="btn btn-quiet btn-sm" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{d.text}</p>
      )}
      {(d.newFriends.length > 0 || d.supporters.length > 0) && (
        <p className="mt-1 text-xs text-dim">
          {d.newFriends.length > 0 && <>New friends: {d.newFriends.join(", ")}. </>}
          {d.supporters.length > 0 && <>Supporters: {d.supporters.join(", ")}.</>}
        </p>
      )}
    </li>
  );
}

/** One entry per stream, newest first. Gemini sees the last three. */
export function DiaryPanel({ view, socket }: { view: MemoryView | null; socket: StreamSocket }) {
  const [shown, setShown] = useState(10);
  if (!view) return <Loading title="Her diary" />;
  return (
    <section className="card">
      <div className="mb-3 flex items-baseline gap-2">
        <h2 className="col-head">Her diary</h2>
        <span className="text-xs text-dim">one entry per stream · Gemini reads the last 3</span>
      </div>
      {view.diary.length ? (
        <>
          <ul>
            {view.diary.slice(0, shown).map((d) => (
              <DiaryEntry key={d.id} d={d} socket={socket} />
            ))}
          </ul>
          {view.diary.length > shown && (
            <button className="btn btn-quiet btn-sm mt-2" onClick={() => setShown(shown + 10)}>
              Show older
            </button>
          )}
        </>
      ) : (
        <p className="text-sm text-dim">Empty for now. Her first entry is written when this stream ends.</p>
      )}
    </section>
  );
}

function NoteEditor({ initial, onSave, onCancel }: { initial: string; onSave: (note: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <input
        className="input min-w-56 flex-1 text-sm"
        autoFocus
        value={text}
        maxLength={500}
        placeholder="e.g. her first-ever subscriber; plays the London every game"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSave(text);
          if (e.key === "Escape") onCancel();
        }}
      />
      <button className="btn btn-primary btn-sm" onClick={() => onSave(text)}>
        Save note
      </button>
      <button className="btn btn-quiet btn-sm" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

/** Everyone she has met: how often they came, what they did for her, and your notes. */
export function ViewersPanel({ view, socket }: { view: MemoryView | null; socket: StreamSocket }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<FriendStatus | "all">("all");
  const [noting, setNoting] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (view?.viewers ?? []).filter((v) => (status === "all" || v.status === status) && (!q || v.name.toLowerCase().includes(q) || (v.note ?? "").toLowerCase().includes(q)));
  }, [view, query, status]);

  if (!view) return <Loading title="Viewers she knows" />;
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, view.viewers.filter((v) => v.status === s).length])) as Record<FriendStatus, number>;

  return (
    <section className="card">
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h2 className="col-head">Viewers she knows</h2>
        <span className="text-xs text-dim">
          {view.viewerCount > view.viewers.length ? `the ${view.viewers.length} seen most recently of ${view.viewerCount}` : plural(view.viewerCount, "viewer")}
        </span>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input max-w-56 text-sm" placeholder="Search names and notes" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search viewers" />
        <div className="flex flex-wrap gap-1 rounded-full bg-cloud p-1" role="radiogroup" aria-label="Show">
          {(["all", ...STATUS_ORDER] as const).map((s) => (
            <button
              key={s}
              role="radio"
              aria-checked={status === s}
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${status === s ? "bg-navy text-white" : "text-mute hover:text-ink"}`}
              onClick={() => setStatus(s)}
            >
              {s === "all" ? "All" : FRIEND_LABEL[s]}
              {s !== "all" && counts[s] > 0 && <span className={status === s ? "text-white/70" : "text-dim"}> {counts[s]}</span>}
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-dim">{view.viewerCount ? "No one matches." : "No one yet. Everyone who chats, follows, subscribes, gifts or raids shows up here."}</p>
      ) : (
        <ul className="max-h-[36rem] overflow-y-auto pr-1">
          {rows.map((v) => {
            const support = [
              v.subs ? `${plural(v.subs, v.platform === "youtube" ? "membership" : "sub")}` : "",
              v.giftedSubs ? `gifted ${v.giftedSubs}` : "",
              v.gifts ? plural(v.gifts, "gift") : "",
              v.raids ? plural(v.raids, "raid") : "",
              v.followedAt ? "follows" : "",
            ].filter(Boolean);
            return (
              <li key={v.key} className="border-t border-line py-2.5 first:border-t-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-bold">{v.name}</span>
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-dim">{v.platform}</span>
                  <StatusChip status={v.status} />
                  <span className="ml-auto text-xs text-dim">last seen {sinceText(v.lastSeen, now)}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mute">
                  <span>{plural(v.streams, "stream")}</span>
                  <span>{plural(v.messages, "message")}</span>
                  {support.length > 0 && <span>{support.join(" · ")}</span>}
                  <span className="text-dim">since {dateOnly(v.firstSeen)}</span>
                  <span className="ml-auto flex gap-2">
                    {noting !== v.key && (
                      <button className="font-semibold text-accent hover:underline" onClick={() => setNoting(v.key)}>
                        {v.note ? "Edit note" : "Add note"}
                      </button>
                    )}
                    {forgetting === v.key ? (
                      <>
                        <span className="text-ink">Forget {v.name}?</span>
                        <button
                          className="font-semibold text-danger hover:underline"
                          onClick={() => {
                            socket.emit("admin:memoryEdit", { type: "forget", key: v.key });
                            setForgetting(null);
                          }}
                        >
                          Yes, forget
                        </button>
                        <button className="font-semibold text-mute hover:underline" onClick={() => setForgetting(null)}>
                          No
                        </button>
                      </>
                    ) : (
                      <button className="font-semibold text-mute hover:text-danger hover:underline" onClick={() => setForgetting(v.key)}>
                        Forget
                      </button>
                    )}
                  </span>
                </div>
                {noting === v.key ? (
                  <NoteEditor
                    initial={v.note ?? ""}
                    onCancel={() => setNoting(null)}
                    onSave={(note) => {
                      socket.emit("admin:memoryEdit", { type: "note", key: v.key, note });
                      setNoting(null);
                    }}
                  />
                ) : (
                  v.note && <p className="mt-1 rounded-lg bg-cloud px-2.5 py-1.5 text-sm">{v.note}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Everyone she has played on Lichess, with her score against them. */
export function OpponentsCard({ view }: { view: MemoryView | null }) {
  if (!view) return <Loading title="Opponents" />;
  return (
    <section className="card">
      <h2 className="col-head mb-3">Opponents</h2>
      {view.opponents.length ? (
        <ul className="max-h-80 overflow-y-auto pr-1 text-sm">
          {view.opponents.map((o) => (
            <li key={o.name.toLowerCase()} className="flex items-baseline gap-2 border-t border-line py-1.5 first:border-t-0">
              <span className="truncate font-semibold">{o.name}</span>
              <span className="text-xs text-dim">{plural(o.games, "game")}</span>
              <span className="ml-auto whitespace-nowrap text-xs font-semibold">
                <span className="text-[#1C6E40]">{o.wins}W</span> <span className="text-danger">{o.losses}L</span> <span className="text-mute">{o.draws}D</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-dim">No finished games yet.</p>
      )}
    </section>
  );
}
