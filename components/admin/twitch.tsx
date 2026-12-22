"use client";

import { useEffect, useRef, useState } from "react";
import type { StreamState, ViewerQueueSettings } from "@/shared/types";
import { QueueTag } from "@/components/overlay/QueueTag";
import type { StreamSocket } from "@/lib/useStream";
import { Hint } from "./Hint";
import { Check, Field, INCREMENTS, LIMITS, clockText, limitLabel, timeAgo } from "./lichess";

type Props = { state: StreamState; socket: StreamSocket };

const SUB_LABEL: Record<string, string> = {
  "channel.chat.message": "Chat",
  "channel.chat.message_delete": "Deleted messages",
  "channel.chat.clear_user_messages": "Timeouts / bans",
  "channel.chat.clear": "Chat clears",
  "channel.follow": "Follows",
  "channel.subscribe": "Subs",
  "channel.subscription.message": "Resubs",
  "channel.subscription.gift": "Gift subs",
  "channel.raid": "Raids",
};

const WAITS = [30, 45, 60, 90, 120, 180, 300];

/** Re-renders every `ms`, for countdowns and "2 min ago". */
function useTick(ms: number) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** Only real EventSub messages carry this explicit platform. Test fixtures stay out. */
export function TwitchChat({ state, connected }: { state: StreamState; connected: boolean }) {
  const { twitch } = state;
  const service = state.services.twitch;
  const live = connected && service.state === "ok";
  const messages = state.chat.filter((m) => m.platform === "twitch");
  const feed = useRef<HTMLUListElement>(null);
  const follow = useRef(true);
  const latest = messages.at(-1)?.id;
  useEffect(() => {
    const list = feed.current;
    if (list && follow.current) list.scrollTop = list.scrollHeight;
    if (!list) follow.current = true;
  }, [latest, live]);

  return (
    <section className="card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="col-head">Twitch chat</h2>
        <a className="text-sm font-semibold underline underline-offset-2" href="#stream">
          {twitch.canConnect ? "Connection settings" : "Set up Twitch"}
        </a>
      </div>
      <p className="mt-1 text-sm text-mute" role="status">
        {!connected ? "Dashboard offline" : live ? `Listening to #${twitch.channel}` :
          !twitch.canConnect ? "Connect your channel from the Stream tab." : service.detail ?? "Waiting for Twitch"}
      </p>
      {live && (messages.length ? (
        <ul ref={feed} role="log" aria-label="Twitch messages" tabIndex={0}
          className="mt-3 max-h-72 space-y-2 overflow-y-auto rounded-xl bg-cloud p-3 text-sm [overflow-wrap:anywhere]"
          onScroll={({ currentTarget: list }) => {
            follow.current = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
          }}>
          {messages.map((m) => (
            <li key={m.id}>
              <time className="mr-2 text-xs tabular-nums text-mute">{new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
              <strong className="mr-2 text-ink">{m.displayName}</strong>
              {m.text}
            </li>
          ))}
        </ul>
      ) : <p className="mt-3 rounded-xl bg-cloud p-3 text-sm text-mute">Waiting for the first message…</p>)}
    </section>
  );
}

export function TwitchPanel({ state, socket }: Props) {
  const { twitch } = state;
  const service = state.services.twitch;
  const [adminToken, setAdminToken] = useState<string | null>(null);
  useEffect(() => {
    try {
      setAdminToken(localStorage.getItem("trixie-admin-token"));
    } catch {
      // storage blocked
    }
  }, []);
  const connectHref = `/twitch/connect${adminToken ? `?token=${encodeURIComponent(adminToken)}` : ""}`;
  const failed = twitch.subscriptions.filter((s) => !s.ok);

  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="col-head">Twitch</h2>
        <a className="text-sm font-semibold underline underline-offset-2" href={`https://www.twitch.tv/${twitch.channel}`} target="_blank" rel="noreferrer">
          #{twitch.channel} ↗
        </a>
      </div>

      {twitch.canConnect && <p role="status" className="mb-3 text-sm text-mute">
        {service.state === "ok" ? <a href="#live" className="font-semibold underline">View live Twitch chat</a> : service.detail}
      </p>}
      {!twitch.canConnect ? (
        <div className="space-y-2 text-sm text-mute">
          <p>
            Register an app at{" "}
            <a className="font-semibold text-ink underline underline-offset-2" href="https://dev.twitch.tv/console/apps" target="_blank" rel="noreferrer">
              dev.twitch.tv/console/apps
            </a>{" "}
            (category Chat Bot, client type Confidential) with this OAuth Redirect URL:
          </p>
          <RedirectUri uri={twitch.redirectUri} />
          <p>
            Put its Client ID and a new Client Secret in <code>.env</code> as <code>TWITCH_CLIENT_ID</code> and <code>TWITCH_CLIENT_SECRET</code>, then
            restart <code>pnpm dev</code>.
          </p>
        </div>
      ) : twitch.login ? (
        <div className="space-y-3">
          <div className="text-[15px]">
            Signed in as <span className="font-semibold">{twitch.login}</span>
            {service.state !== "ok" && <span className="text-dim"> · {service.state}</span>}
          </div>
          {twitch.subscriptions.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {twitch.subscriptions.map((s) => (
                <li
                  key={s.type}
                  title={s.detail ?? s.type}
                  className={`rounded-md px-1.5 py-px text-xs font-bold ${s.ok ? "bg-[#DDF3FB] text-[#0B6E8C]" : "bg-[#FCE8E6] text-[#B3261E]"}`}
                >
                  {s.ok ? "✓" : "✕"} {SUB_LABEL[s.type] ?? s.type}
                </li>
              ))}
            </ul>
          )}
          {failed.some((s) => s.type.startsWith("channel.sub")) && (
            <p className="text-sm text-mute">Check subscription permissions and channel eligibility for sub alerts.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-quiet btn-sm" href={connectHref}>
              Sign in again
            </a>
            <button className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:twitchSignOut")}>
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <a className="btn btn-primary w-full justify-center" href={connectHref}>
            Connect Twitch
          </a>
          <p className="text-sm text-mute">
            Sign in as <span className="font-semibold text-ink">{twitch.channel}</span>. The app&apos;s OAuth Redirect URL must be:
          </p>
          <RedirectUri uri={twitch.redirectUri} />
        </div>
      )}
    </section>
  );
}

export function RedirectUri({ uri }: { uri: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg bg-cloud px-2 py-1.5 text-[13px]">{uri}</code>
      <button
        className="btn btn-quiet btn-sm"
        onClick={() =>
          void navigator.clipboard?.writeText(uri).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1_500);
          })
        }
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function ViewerQueuePanel({ state, socket }: Props) {
  useTick(1_000);
  const q = state.viewerQueue;
  const s = q.settings;
  const set = (patch: Partial<ViewerQueueSettings>) => socket.emit("admin:viewerQueue", { type: "settings", settings: patch });
  const lichessOk = state.services.lichess.state === "ok";
  const twitchOk = state.services.twitch.state === "ok";
  const live = state.game?.status === "started" || state.game?.status === "created";
  const ultra = (limit: number, inc: number) => limit + 40 * inc < 29;

  return (
    <section className="card">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="col-head">
          Viewer queue
          <Hint>
            Viewers type <code>!challenge &lt;lichess name&gt;</code> in chat. The first in line gets a challenge on Lichess and a
            mention in chat.
          </Hint>
        </h2>
        <span className="pill !h-6">{q.entries.length} waiting</span>
      </div>
      {!twitchOk && <p className="mb-3 text-xs text-dim">Twitch isn&apos;t connected, so nobody can join from there.</p>}

      <div className="space-y-2.5">
        <Check checked={s.open} onChange={(open) => set({ open })} label="Open" hint="Viewers can join with !challenge." />
        <Check
          checked={s.auto}
          onChange={(auto) => set({ auto })}
          label="Challenge the next viewer automatically"
          hint="Whenever Trixie is free, 15 seconds after each game."
        />
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <Field label="Time" htmlFor="vq-limit">
          <select id="vq-limit" className="input !py-2" value={s.limitSec} onChange={(e) => set({ limitSec: Number(e.target.value) })}>
            {LIMITS.map((v) => (
              <option key={v} value={v} disabled={ultra(v, s.incrementSec)}>
                {limitLabel(v)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Increment" htmlFor="vq-inc">
          <select id="vq-inc" className="input !py-2" value={s.incrementSec} onChange={(e) => set({ incrementSec: Number(e.target.value) })}>
            {INCREMENTS.map((v) => (
              <option key={v} value={v} disabled={ultra(s.limitSec, v)}>
                {v}s
              </option>
            ))}
          </select>
        </Field>
        <Field label="To accept" htmlFor="vq-wait">
          <select id="vq-wait" className="input !py-2" value={s.waitSec} onChange={(e) => set({ waitSec: Number(e.target.value) })}>
            {[...new Set([...WAITS, s.waitSec])].sort((a, b) => a - b).map((v) => (
              <option key={v} value={v}>
                {v < 60 ? `${v}s` : `${v / 60} min`}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="mt-2">
        <Check checked={s.rated} onChange={(rated) => set({ rated })} label="Rated" />
      </div>

      {q.current && (
        <div className="mt-3 rounded-xl border-2 border-[#1662F0] bg-[#F3F7FF] p-3 text-[15px]">
          Challenging <span className="font-semibold">{q.current.lichessName}</span>
          <span className="text-dim"> ({q.current.source === "lichess" ? "challenged on Lichess" : `${q.current.twitchName} on ${q.current.source === "youtube" ? "YouTube" : "Twitch"}`})</span>
          <div className="mt-1 flex items-center gap-2 text-sm text-mute">
            {Math.max(0, Math.ceil((q.current.until - Date.now()) / 1000))}s left to accept
            {q.current.challengeUrl && (
              <a className="ml-auto font-semibold underline underline-offset-2" href={q.current.challengeUrl} target="_blank" rel="noreferrer">
                Challenge ↗
              </a>
            )}
          </div>
        </div>
      )}

      {q.entries.length > 0 ? (
        <ol className="mt-3 space-y-1.5">
          {q.entries.map((e, i) => (
            <li key={e.id} className="flex items-center gap-2 text-sm">
              <span className="w-5 shrink-0 text-right font-bold text-dim">{i + 1}</span>
              <QueueTag source={e.source} role={e.role} size={20} />
              <span className="min-w-0 flex-1 truncate">
                <a className="font-semibold underline-offset-2 hover:underline" href={`https://lichess.org/@/${e.lichessName}`} target="_blank" rel="noreferrer">
                  {e.lichessName}
                </a>
                <span className="text-dim">
                  {" "}
                  · {e.twitchName} · {timeAgo(e.at)}
                </span>
              </span>
              <button
                className="btn btn-quiet btn-sm !px-2"
                onClick={() => socket.emit("admin:viewerQueue", { type: "remove", id: e.id })}
                aria-label={`Remove ${e.twitchName}`}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
      ) : (
        !q.current && <p className="mt-3 text-sm text-dim">Nobody in line.</p>
      )}

      <div className="mt-3 flex gap-2">
        <button
          className="btn btn-primary btn-sm"
          onClick={() => socket.emit("admin:viewerQueue", { type: "next" })}
          disabled={!lichessOk || live || Boolean(q.current) || q.entries.length === 0}
        >
          Challenge next ({s.rated ? "rated" : "casual"} {clockText(s.limitSec, s.incrementSec)})
        </button>
        {q.entries.length > 0 && (
          <button className="btn btn-quiet btn-sm ml-auto" onClick={() => socket.emit("admin:viewerQueue", { type: "clear" })}>
            Clear
          </button>
        )}
      </div>
    </section>
  );
}
