"use client";

import { useEffect, useState, type ReactNode } from "react";
import { SERVICES, type ServiceName, type StreamState } from "@/shared/types";
import { useStream, type StreamSocket } from "@/lib/useStream";
import { FloatingPreview } from "./Preview";
import { YouTubePanel } from "./youtube";
import { AnnouncementPanel, GoalPanel, LogPanel, MoodPanel, MoveCommentsPanel, MusicPanel, QueuePanel, RehearsalPanel, SpeechOutputPanel, StatusPanel, TestPanel, WriterChip } from "./panels";
import { BotSettingsPanel, ChallengeSomeonePanel, LichessPanel } from "./lichess";
import { TwitchChat, TwitchPanel, ViewerQueuePanel } from "./twitch";
import { CreditsBar, CreditsPanel, GeminiUsageBar, TaggedText, VoiceLibraryPanel } from "./voice";
import { LinesPanel } from "./lines";
import { SpeakPanel } from "./prompt";
import { QuickPanel } from "./quick";
import { BrainPanel, TalkModesCard } from "./brain";
import { DiaryPanel, OpponentsCard, StoryCard, ThisStreamCard, useMemoryView, ViewersPanel } from "./memory";
import { FeedbackPanel } from "./feedback";

const TABS = [
  { id: "live", label: "Live" },
  { id: "talk", label: "Talk" },
  { id: "memory", label: "Memory" },
  { id: "lines", label: "Lines" },
  { id: "voice", label: "Voice" },
  { id: "chess", label: "Chess" },
  { id: "stream", label: "Stream" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const isTab = (v: string): v is Tab => TABS.some((t) => t.id === v);

/** The open tab, kept in the address (#lines) so a refresh stays on it. */
function useTab(): [Tab, (t: Tab) => void] {
  const [tab, setTab] = useState<Tab>("live");
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1);
      setTab(isTab(h) ? h : "live");
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const go = (t: Tab) => {
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${t}`);
    setTab(t);
  };
  return [tab, go];
}

export function Dashboard() {
  const { state, connected, socket, clips } = useStream("admin");
  const [tab, setTab] = useTab();
  const waiting = state?.queue.filter((s) => s.awaitingApproval).length ?? 0;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-[120rem] flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/caissa-mark.svg" alt="" className="h-8 w-8" />
            <div className="leading-none">
              <div className="eyebrow !text-[10px]">Control room</div>
              <div className="text-lg font-bold">Trixie</div>
            </div>
          </div>

          <nav className="flex gap-1 rounded-full bg-cloud p-1" aria-label="Sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={`relative rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${tab === t.id ? "bg-navy text-white" : "text-mute hover:text-ink"}`}
                aria-current={tab === t.id ? "page" : undefined}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                {t.id === "live" && waiting > 0 && (
                  <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[11px] font-bold text-white">
                    {waiting}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex flex-wrap items-center gap-3">
            {state && <StatusDots state={state} />}
            {state && socket && <PaidCallsToggle socket={socket} on={!state.noSpend && !state.spendLock} lock={state.spendLock} />}
            <a className="pill hover:bg-line" href="/overlay?bg=1&fit=1" target="_blank" rel="noreferrer">
              Open overlay ↗
            </a>
            <span className="pill">
              <span className="h-2 w-2 rounded-full" style={{ background: connected ? "#12B8E8" : "#B3261E" }} />
              {connected ? "Connected" : "Server offline"}
            </span>
          </div>
        </div>
        {state && socket && <OnAir state={state} socket={socket} onShowQueue={() => setTab("live")} showQueueLink={tab !== "live"} />}
      </header>

      <main className="mx-auto max-w-[120rem] px-6 py-6">
        {!state || !socket ? (
          <div className="card text-mute">
            Connecting to the server… If this doesn’t change, check that <code>pnpm dev</code> is running and, if you set
            ADMIN_TOKEN, that the URL has <code>?token=…</code>.
          </div>
        ) : tab === "live" ? (
          <Columns
            main={
              <>
                <CreditsBar state={state} socket={socket} />
                <GeminiUsageBar state={state} />
                <QuickPanel state={state} socket={socket} />
                <SpeakPanel state={state} socket={socket} />
                <LichessPanel state={state} socket={socket} />
              </>
            }
            side={
              <>
                <TwitchChat state={state} connected={connected} />
                <QueuePanel state={state} socket={socket} />
                <TalkModesCard state={state} socket={socket} onMore={() => setTab("talk")} />
                <MoodPanel state={state} socket={socket} />
              </>
            }
          />
        ) : tab === "talk" ? (
          <Columns main={<MoveCommentsPanel state={state} socket={socket} />} side={<BrainPanel state={state} socket={socket} />} />
        ) : tab === "memory" ? (
          <MemoryTab socket={socket} />
        ) : tab === "lines" ? (
          <LinesPanel state={state} socket={socket} clips={clips} />
        ) : tab === "voice" ? (
          <Columns
            main={<VoiceLibraryPanel state={state} socket={socket} clips={clips} />}
            side={
              <>
                <CreditsPanel state={state} socket={socket} />
                <SpeechOutputPanel state={state} socket={socket} />
              </>
            }
          />
        ) : tab === "chess" ? (
          <Columns
            main={<BotSettingsPanel state={state} socket={socket} />}
            side={
              <>
                <ViewerQueuePanel state={state} socket={socket} />
                <ChallengeSomeonePanel state={state} socket={socket} />
              </>
            }
          />
        ) : (
          <Columns
            main={
              <>
                <RehearsalPanel state={state} clips={clips} socket={socket} />
                <div className="grid gap-6 lg:grid-cols-2">
                  <AnnouncementPanel state={state} socket={socket} />
                  <MusicPanel state={state} socket={socket} />
                  <GoalPanel state={state} socket={socket} />
                </div>
                <LogPanel logs={state.logs} />
              </>
            }
            side={
              <>
                <StatusPanel state={state} />
                <YouTubePanel state={state} socket={socket} />
                <TwitchPanel state={state} socket={socket} />
                <TestPanel socket={socket} />
              </>
            }
          />
        )}
        <FloatingPreview />
      </main>
    </div>
  );
}

/** Her memory: who she knows, her diary, her story, this stream, and viewers' !feedback. Loaded only while the tab is open. */
function MemoryTab({ socket }: { socket: StreamSocket }) {
  const view = useMemoryView(socket);
  return (
    <Columns
      main={
        <>
          <ViewersPanel view={view} socket={socket} />
          <DiaryPanel view={view} socket={socket} />
        </>
      }
      side={
        <>
          <ThisStreamCard view={view} socket={socket} />
          <FeedbackPanel socket={socket} />
          <StoryCard view={view} socket={socket} />
          <OpponentsCard view={view} />
        </>
      }
    />
  );
}

function Columns({ main, side }: { main: ReactNode; side: ReactNode }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="min-w-0 space-y-6">{main}</div>
      <aside className="space-y-6">{side}</aside>
    </div>
  );
}

const SERVICE_SHORT: Record<ServiceName, string> = {
  lichess: "Lichess",
  engine: "Engine",
  stockfish: "Explainer",
  youtube: "YouTube",
  twitch: "Twitch",
  gemini: "Brain",
  elevenlabs: "Voice",
};
const DOT: Record<string, string> = { ok: "#12B8E8", ready: "#1662F0", connecting: "#9BE6FF", off: "#C3D3EE", error: "#B3261E" };

/** One dot per service; hover for the details (the Stream tab has the full list). */
function StatusDots({ state }: { state: StreamState }) {
  return (
    <ul className="flex items-center gap-3" aria-label="Connections">
      {SERVICES.map((name) => {
        const s = state.services[name];
        return (
          <li key={name} className="flex items-center gap-1.5 text-xs font-semibold text-mute" title={`${SERVICE_SHORT[name]}: ${s.state}${s.detail ? ` · ${s.detail}` : ""}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: DOT[s.state] }} />
            {SERVICE_SHORT[name]}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * "Paid calls" toggle (server/spend-guard.ts). On (gold): Gemini and ElevenLabs are live. Off (grey):
 * nothing that costs money goes out. Locked for this run (Claude Code started the server), it stays off
 * and can't be switched; the tooltip says why.
 */
const GOLD = "#D4A017";
function PaidCallsToggle({ socket, on, lock }: { socket: StreamSocket; on: boolean; lock: string | null }) {
  const tip = lock
    ? lock
    : on
      ? "Gemini and ElevenLabs are on. Click to turn paid calls off while testing."
      : "Paid calls are off: saved clips still play, new lines are silent, talk uses hard-coded lines. Click to turn them back on.";
  return (
    <button
      role="switch"
      aria-checked={on}
      disabled={!!lock}
      title={tip}
      onClick={() => socket.emit("admin:noSpend", on)}
      className={`pill ${on ? "font-semibold" : "text-dim opacity-60 hover:opacity-90"} ${lock ? "cursor-not-allowed" : ""}`}
      style={on ? { borderColor: GOLD, background: `${GOLD}1F`, color: "#8A6500" } : undefined}
    >
      <span
        className="relative inline-block h-4 w-7 rounded-full transition-colors"
        style={{ background: on ? GOLD : "var(--color-line-strong)" }}
      >
        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${on ? "left-3.5" : "left-0.5"}`} />
      </span>
      Paid calls {on ? "On" : "Off"}
    </button>
  );
}

/** What she's saying right now, on every tab. */
function OnAir({ state, socket, onShowQueue, showQueueLink }: { state: StreamState; socket: StreamSocket; onShowQueue: () => void; showQueueLink: boolean }) {
  const speaking = state.speaking;
  const waiting = state.queue.filter((s) => s.awaitingApproval).length;
  const queued = state.queue.length - waiting;
  if (!speaking && !state.voice.generating && state.queue.length === 0) return null;
  return (
    <div className="border-t border-line bg-cloud/70">
      <div className="mx-auto flex max-w-[120rem] items-center gap-3 px-6 py-2 text-sm">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${speaking ? "bg-cyan" : "bg-accent"}`} style={speaking ? { boxShadow: "0 0 8px #12B8E8" } : undefined} />
        {speaking ? (
          <>
            <span className="shrink-0 font-bold">On air · {speaking.emotion}</span>
            <WriterChip speech={speaking} />
            <span className="min-w-0 truncate">
              <TaggedText text={speaking.script ?? speaking.text} />
            </span>
            <button className="btn btn-quiet btn-sm ml-auto shrink-0 !min-h-7 !bg-white" onClick={() => socket.emit("admin:stopSpeaking")}>
              Stop
            </button>
          </>
        ) : (
          <span className="font-semibold">{state.voice.generating ? "Voicing her next line…" : "Quiet"}</span>
        )}
        {(queued > 0 || waiting > 0) && (
          <span className={`shrink-0 text-mute ${speaking ? "" : "ml-auto"}`}>
            {queued > 0 && `${queued} queued`}
            {queued > 0 && waiting > 0 && " · "}
            {waiting > 0 &&
              (showQueueLink ? (
                <button className="font-semibold text-accent hover:underline" onClick={onShowQueue}>
                  {waiting} need approval →
                </button>
              ) : (
                <b className="text-accent">{waiting} need approval</b>
              ))}
          </span>
        )}
      </div>
    </div>
  );
}
