"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CLOCK_SPEEDS, type Emotion, type Ratings as RatingsView, type Speech, type StreamAlert, type StreamState } from "@/shared/types";
import { emotionAt, emotionTimeline, lineTiming } from "@/shared/voice";
import { useStream, type StreamSocket } from "@/lib/useStream";
import { SvgBoard } from "./SvgBoard";
import { ReviewTag } from "./ReviewTag";
import { useReviewFrame } from "./useReviewFrame";
import { MatchCard } from "./PlayerCard";
import { Chibi } from "./Chibi";
import { FeelingBadge } from "./FeelingsCard";
import { HeadToHeadPanel } from "./HeadToHeadPanel";
import { OpeningCard } from "./OpeningCard";
import { SessionPanel } from "./SessionPanel";
import { ChatPanel } from "./ChatPanel";
import { Avatar } from "./Avatar";
import { InfoBar } from "./InfoBar";
import { AlertToast } from "./Alerts";
import { AnnouncementBar } from "./AnnouncementBar";
import { MusicPlayer } from "./Music";
import { GameSounds } from "./GameSounds";

/*
  1920 × 1080 stage on one grid: 24px from the edges, 16px between everything.
  Three columns, left 24–512 · centre 528–1392 · right 1408–1896; the top bar's parts sit above them.
  ┌ top bar y 24–80: title + rating │ announcement        │ record (W L D) ┐
  │ players                         │ board 864² y 96–960 │ chat y 96–616  │
  │ head to head                    │                     │                │
  │ opening                         │                     │ webcam         │
  │ this stream, up next            │ info bar y 976–1056 │ y 632–1056     │
  └ every column ends at y 1056 ───────────────────────────────────────────┘
*/
const W = 1920;
const H = 1080;
const EDGE = 24;
const GAP = 16;
const SIDE_W = 488;
const BOARD = 864;
const LEFT_X = EDGE;
const CENTRE_X = LEFT_X + SIDE_W + GAP;
const RIGHT_X = CENTRE_X + BOARD + GAP;
const TOP_Y = EDGE;
const TOP_H = 56;
const BODY_Y = TOP_Y + TOP_H + GAP;
const BOTTOM = H - EDGE;
const INFO_Y = BODY_Y + BOARD + GAP;
const CAM_H = 424;
const CAM_Y = BOTTOM - CAM_H;
const ALERT_MS = 4_500;

export const SPEED_LABEL: Record<string, string> = { bullet: "Bullet", blitz: "Blitz", rapid: "Rapid", classical: "Classical" };

export function Overlay({ preview, backdrop, fit }: { preview: boolean; backdrop: boolean; fit: boolean }) {
  const { state, connected, alert: current, speaking, audioClock, lineEmotion } = useOverlayFeed(preview);
  const scale = useFitScale(fit, W, H);

  const game = state?.game ?? null;
  const trixie = game?.trixieColor ?? "white";
  const opponent = trixie === "white" ? "black" : "white";
  const running = game?.status === "started" && game.clockRunning !== false;
  // Between games, once she's done talking about the last one: who's next, or how to play her.
  const inPlay = game?.status === "started" || game?.status === "created";
  const lobby = state?.bot.lobby.kind ?? "waiting";
  // Her after-game review takes the board (only for the game it's about).
  const review = state?.review && state.review.gameId === game?.id ? state.review : null;
  const reviewFrame = useReviewFrame(review, speaking, audioClock);
  const showNext = !review && (!game || (!inPlay && lobby !== "playing" && lobby !== "wrappingUp"));

  return (
    <div
      className={`relative overflow-hidden font-sans text-jacket ${backdrop ? "stage-bg" : ""}`}
      style={{
        width: W,
        height: H,
        transform: fit ? `scale(${scale})` : undefined,
        transformOrigin: "top left",
      }}
    >
      {/* ── Top bar: one part above each column ── */}
      <div className="panel absolute flex items-center gap-3 px-2" style={{ left: LEFT_X, top: TOP_Y, width: SIDE_W, height: TOP_H }}>
        <Chibi name="smug" size={40} round={0.32} />
        <div className="font-pop text-[28px] font-bold leading-none tracking-tight">
          <span className="text-pop">Trixie</span> plays chess
        </div>
        <span className="ml-auto">
          <Ratings ratings={state?.bot.ratings} accepts={state?.bot.settings.challenge.speeds ?? []} playing={game?.status === "started" ? game.speed : undefined} />
        </span>
      </div>
      <div className="absolute flex" style={{ left: CENTRE_X, top: TOP_Y, width: BOARD, height: TOP_H }}>
        <AnnouncementBar announcement={state?.announcement} />
      </div>
      <div className="panel absolute flex items-center gap-2 pl-5 pr-2" style={{ left: RIGHT_X, top: TOP_Y, width: SIDE_W, height: TOP_H }}>
        <span className="panel-eyebrow">Record</span>
        {!connected && (
          <span className="chip ml-1 !text-alarm">
            <span className="h-2 w-2 rounded-full bg-alarm" style={{ animation: "signal 900ms ease-in-out infinite" }} />
            offline
          </span>
        )}
        <div className="ml-auto flex gap-2">
          <Stat label="W" value={state?.record.wins ?? 0} look="tip" />
          <Stat label="L" value={state?.record.losses ?? 0} look="jacket" />
          <Stat label="D" value={state?.record.draws ?? 0} look="hair" />
        </div>
      </div>

      {/* ── Left column ───────────────────────── */}
      <div className="absolute flex flex-col" style={{ left: LEFT_X, top: BODY_Y, width: SIDE_W, height: BOTTOM - BODY_Y, gap: GAP }}>
        <MatchCard
          opponent={{
            player: game?.[opponent],
            color: opponent,
            isTrixie: false,
            toMove: game?.turn === opponent,
            running,
            clockAt: game?.clockAt ?? 0,
            info: game?.opponentInfo,
          }}
          trixie={{
            player: game?.[trixie] ?? { name: "Trixie_Tal", title: "BOT" },
            color: trixie,
            isTrixie: true,
            toMove: game?.turn === trixie,
            running,
            clockAt: game?.clockAt ?? 0,
          }}
        />
        <HeadToHeadPanel game={game} session={state?.session ?? []} />
        {game?.opening && <OpeningCard opening={game.opening} />}
        <SessionPanel games={state?.session ?? []} queue={state?.viewerQueue} />
      </div>

      {/* ── Board (fills the centre column) ───── */}
      <div className="absolute" style={{ left: CENTRE_X, top: BODY_Y }}>
        {/* One board for the game and her review, so the pieces slide from one to the other. */}
        <SvgBoard
          fen={reviewFrame ? reviewFrame.fen : game?.fen}
          orientation={trixie}
          lastMove={reviewFrame ? reviewFrame.lastMove : game?.lastMove}
          check={!reviewFrame && game && /[+#]$/.test(game.moves.at(-1) ?? "") ? game.turn : false}
          arrows={reviewFrame?.arrows}
          marks={reviewFrame?.marks}
          size={BOARD}
        />
        {review && reviewFrame && <ReviewTag title={review.title} frame={reviewFrame} orientation={trixie} />}
        {showNext && state && (
          <div className="absolute inset-0 flex items-center justify-center">
            {/* A finished game stays on the board, faded behind the card. */}
            {game && <div className="absolute inset-0 rounded-[18px]" style={{ background: "rgb(248 249 250 / 62%)", backdropFilter: "blur(2px)" }} />}
            <NextGameCard state={state} />
          </div>
        )}
      </div>

      {/* ── Alerts (over the board) ───────────── */}
      <div className="absolute flex justify-center" style={{ left: CENTRE_X, top: BODY_Y + 32, width: BOARD }}>
        <AlertToast alert={current} />
      </div>

      {/* ── Info bar (no subtitles: who she's answering, how to play her, supporters, the goal) ── */}
      <div className="absolute" style={{ left: CENTRE_X, top: INFO_Y, width: BOARD, height: BOTTOM - INFO_Y }}>
        <InfoBar state={state} speaking={speaking} boardCard={Boolean(showNext && state)} />
      </div>

      {/* ── Right column ──────────────────────── */}
      <div className="absolute" style={{ left: RIGHT_X, top: BODY_Y, width: SIDE_W, height: CAM_Y - GAP - BODY_Y }}>
        <ChatPanel messages={state?.chat ?? []} highlightId={speaking?.replyTo?.id} />
      </div>
      <div className="absolute" style={{ left: RIGHT_X, top: CAM_Y, width: SIDE_W, height: CAM_H }}>
        {/* Text-only lines don't move her mouth. */}
        <Avatar emotion={lineEmotion ?? state?.mood ?? "neutral"} speech={speaking?.output === "text" ? null : speaking} clock={audioClock} />
        <div className="absolute left-4 top-4 z-10">
          <FeelingBadge game={game} />
        </div>
      </div>

      {/* The dashboard's preview stays silent; OBS gets the music. */}
      <MusicPlayer music={state?.music} talking={Boolean(speaking)} enabled={!preview} />
      <GameSounds game={state?.game} volume={state?.music?.sfx ?? 0} enabled={!preview} />
    </div>
  );
}

/**
 * Everything a layout needs from the server: the state, one alert at a time, and the current
 * line's voice (played here, muted in preview) with the face that goes with it.
 */
export function useOverlayFeed(preview: boolean) {
  const [alertQueue, setAlertQueue] = useState<StreamAlert[]>([]);
  const onAlert = useCallback((a: StreamAlert) => setAlertQueue((q) => [...q, a]), []);
  const { state, connected, socket } = useStream("overlay", { preview, onAlert });

  // Show one alert at a time.
  const alert = alertQueue[0] ?? null;
  useEffect(() => {
    if (!alert) return;
    const t = setTimeout(() => setAlertQueue((q) => q.slice(1)), ALERT_MS);
    return () => clearTimeout(t);
  }, [alert]);

  const speaking = state?.speaking ?? null;
  const audioClock = useSpeechAudio(speaking, socket, preview);
  const lineEmotion = useLineEmotion(speaking?.output === "text" ? null : speaking, audioClock);
  return { state, connected, alert, speaking, audioClock, lineEmotion };
}

/** Optional scale-to-window for checking a layout in a normal browser. */
export function useFitScale(fit: boolean, width: number, height: number) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!fit) return;
    const update = () => setScale(Math.min(window.innerWidth / width, window.innerHeight / height));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [fit, width, height]);
  return scale;
}

const STAT_LOOK = {
  tip: { bg: "linear-gradient(135deg, #A9D6F8, #6CB4EE)", fg: "#23252A" },
  jacket: { bg: "linear-gradient(135deg, #3A3D45, #23252A)", fg: "#F8F9FA" },
  hair: { bg: "#FFFFFF", fg: "#5A606B" },
} as const;

/** How long each speed's rating shows before the next one, between games. */
const RATING_MS = 4_000;

/**
 * Her Lichess rating, one speed at a time so the title stays compact (and the announcement gets
 * the middle of the top bar). During a game it shows that game's speed; otherwise it cycles
 * through the speeds she has played (on a brand-new account, the ones she accepts, marked "new").
 */
export function Ratings({ ratings, accepts, playing }: { ratings: RatingsView | undefined; accepts: readonly string[]; playing: string | undefined }) {
  const played = ratings ? CLOCK_SPEEDS.filter((s) => (ratings[s]?.games ?? 0) > 0) : [];
  const speeds = played.length ? played : CLOCK_SPEEDS.filter((s) => accepts.includes(s));
  const cycling = !playing && speeds.length > 1;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!cycling) return;
    const t = setInterval(() => setTick((n) => n + 1), RATING_MS);
    return () => clearInterval(t);
  }, [cycling]);

  if (!ratings) return <span className="chip h-10 !px-4 !text-[16px]">Lichess</span>;
  const s = playing && (CLOCK_SPEEDS as readonly string[]).includes(playing) ? (playing as (typeof CLOCK_SPEEDS)[number]) : speeds[tick % Math.max(1, speeds.length)];
  if (!s) return null;
  const r = ratings[s];
  const isNew = !r || (r.games ?? 0) === 0;
  return (
    <span key={s} className={`chip h-10 !px-4 !text-[16px] ${s === playing ? "chip-tip" : ""}`} style={{ animation: "fade-up 300ms cubic-bezier(0.2, 0.9, 0.3, 1) both" }}>
      {SPEED_LABEL[s]}
      <span className="font-pop font-bold tabular-nums">{isNew ? "new" : r.rating}</span>
    </span>
  );
}

export function Stat({ label, value, look }: { label: string; value: number; look: keyof typeof STAT_LOOK }) {
  const l = STAT_LOOK[look];
  return (
    <div
      className="flex h-10 items-center gap-2 rounded-[14px] px-3.5"
      style={{ background: l.bg, color: l.fg }}
    >
      <span className="font-pop text-[26px] font-bold leading-none tabular-nums">{value}</span>
      <span className="text-[14px] font-extrabold uppercase tracking-[0.14em] opacity-80">{label}</span>
    </div>
  );
}

/** "Waiting for the next opponent" with how to play her, or who's coming when a game is lining up. */
export function NextGameCard({ state }: { state: StreamState }) {
  const { bot, viewerQueue } = state;
  const lobby = bot.lobby;

  if (lobby.kind === "liningUp") {
    return (
      <div className="panel tone-tip relative max-w-[700px] px-10 py-7 text-center">
        <div className="panel-eyebrow mb-2 justify-center">Next game</div>
        <div className="font-pop text-[46px] font-bold leading-none">
          Get <span className="text-pop">ready!</span>
        </div>
        <div className="mt-3 flex items-center justify-center gap-2 text-[20px] font-semibold text-jacket">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-tip" style={{ animation: "signal 1s ease-in-out infinite" }} />
          {lobby.sent && lobby.opponent ? (
            <span>
              Challenge sent to <span className="font-bold text-tip-deep">{lobby.opponent}</span>, accept it on Lichess!
            </span>
          ) : lobby.opponent ? (
            <span>
              <span className="font-bold text-tip-deep">{lobby.opponent}</span> wants to play. Starting soon…
            </span>
          ) : (
            <span>Starting soon…</span>
          )}
        </div>
      </div>
    );
  }

  const chat = viewerQueue.settings.open;
  const lichess = bot.mode !== "off" && bot.account;
  const c = bot.settings.challenge;
  const speeds = c.speeds.map((sp) => SPEED_LABEL[sp] ?? sp);
  const speedText = speeds.length > 1 ? `${speeds.slice(0, -1).join(", ")} or ${speeds.at(-1)}` : (speeds[0] ?? "");
  const ratedText = c.rated && c.casual ? "rated or casual" : c.rated ? "rated" : "casual";

  return (
    <div className="panel tone-tip relative max-w-[700px] px-10 py-7 text-center">
      <div className="panel-eyebrow mb-2 justify-center">
        <span className="h-2 w-2 rounded-full bg-tip" style={{ animation: "signal 1.4s ease-in-out infinite" }} />
        Waiting for the next opponent
      </div>
      <div className="font-pop text-[46px] font-bold leading-none">
        Play <span className="text-pop">Trixie!</span>
      </div>
      {chat || lichess ? (
        <div className="mt-4 flex flex-col items-center gap-2.5 text-[19px] font-semibold text-jacket-mute">
          {chat && (
            <div>
              Type{" "}
              <span className="rounded-lg px-2 py-0.5 font-bold text-hair" style={{ background: "#23252A" }}>
                !challenge YourLichessName
              </span>{" "}
              in chat
            </div>
          )}
          {lichess && (
            <div>
              {chat ? "or challenge " : "Challenge "}
              <span className="font-bold text-tip-deep">@{bot.account}</span> on Lichess
              {speedText && (
                <span className="text-jacket-mute">
                  {" "}
                  · {speedText}, {ratedText}
                </span>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3 text-[19px] font-semibold text-jacket-mute">She&apos;s taking a little break. Back soon!</div>
      )}
      <QueueLine queue={viewerQueue} />
    </div>
  );
}

function QueueLine({ queue }: { queue: StreamState["viewerQueue"] | undefined }) {
  if (!queue) return null;
  const { current, entries } = queue;
  if (!current && !entries.length) return null;
  return (
    <div className="mt-4 flex items-center justify-center gap-2 text-[19px] font-semibold text-jacket">
      {current ? (
        <>
          <span className="h-2.5 w-2.5 rounded-full bg-tip" style={{ animation: "signal 1s ease-in-out infinite" }} />
          Challenge sent to <span className="font-bold text-tip-deep">{current.lichessName}</span>, accept on Lichess!
        </>
      ) : (
        <>
          Next up: <span className="font-bold text-tip-deep">{entries[0].twitchName}</span>
          {entries.length > 1 && <span className="text-jacket-mute">· {entries.length - 1} more in line</span>}
        </>
      )}
    </div>
  );
}

/**
 * Plays the current line's voice and tells the server when it's over. Lines without
 * audio (subtitle only, or no ElevenLabs) end after their estimated duration. The
 * dashboard's preview plays muted, just for the timing.
 * Returns a clock in ms into the audio for the lip sync (null = not playing yet).
 */
function useSpeechAudio(
  speaking: Speech | null,
  socket: StreamSocket | null,
  muted: boolean,
): (() => number | null) | undefined {
  const reported = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** When the audio couldn't play: the lip sync runs on the wall clock from this moment instead. */
  const silentSince = useRef<number | null>(null);
  const id = speaking?.id;
  const url = speaking && speaking.output !== "text" ? speaking.audioUrl : undefined;
  const fallbackMs = speaking?.durationMs ?? 3_000;

  useEffect(() => {
    if (!id || !socket) return;
    const done = () => {
      if (reported.current === id) return;
      reported.current = id;
      socket.emit("overlay:speechDone", id);
    };
    let fallback: ReturnType<typeof setTimeout> | undefined;
    silentSince.current = null;
    const fallBack = () => {
      if (fallback) return;
      silentSince.current = performance.now();
      fallback = setTimeout(done, fallbackMs);
    };
    if (!url) {
      fallBack();
      return () => clearTimeout(fallback);
    }

    const audio = new Audio(url);
    audio.muted = muted;
    audio.addEventListener("ended", done);
    // Tell the server how much is left once it really plays, so it waits for the real end.
    audio.addEventListener(
      "playing",
      () => {
        if (Number.isFinite(audio.duration)) socket.emit("overlay:speechPlaying", id, (audio.duration - audio.currentTime) * 1000);
      },
      { once: true },
    );
    audio.addEventListener("error", fallBack);
    // A normal browser tab may refuse to play sound before a click; OBS doesn't.
    audio.play().catch(fallBack);
    audioRef.current = audio;
    return () => {
      clearTimeout(fallback);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      if (audioRef.current === audio) audioRef.current = null;
    };
    // Only a new line or new audio restarts playback, not every state push.
  }, [id, url, socket, muted]); // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(
    () =>
      url
        ? () => {
            const a = audioRef.current;
            if (a && !a.paused) return a.currentTime * 1000;
            return silentSince.current === null ? null : performance.now() - silentSince.current;
          }
        : undefined,
    [url],
  );
}

/**
 * Her face while she talks: follows the emotion tags in the line ("[excited] … [sad] …")
 * at the moment each is spoken, by the audio's clock. Null when she isn't talking.
 */
/**
 * After a line ends her face keeps its last expression this long before going back to her mood,
 * like a person letting a reaction settle instead of snapping straight to a blank look.
 * A new line takes over at once.
 */
export const EMOTION_LINGER_MS = 2_500;

function useLineEmotion(speaking: Speech | null, clock: (() => number | null) | undefined): Emotion | null {
  const [emotion, setEmotion] = useState<Emotion | null>(null);
  const shown = useRef<Emotion | null>(null);
  const frames = useMemo(
    () => (speaking ? emotionTimeline(lineTiming(speaking), speaking.emotion) : null),
    [speaking?.id, speaking?.alignment, speaking?.script, speaking?.durationMs], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => {
    const show = (e: Emotion | null) => {
      shown.current = e;
      setEmotion(e);
    };
    if (!frames) {
      // The line is over: hold its last face a moment, then hand back to her mood.
      if (shown.current === null) return;
      const linger = setTimeout(() => show(null), EMOTION_LINGER_MS);
      return () => clearTimeout(linger);
    }
    show(frames[0].emotion);
    if (frames.length < 2) return;
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const t = clock ? (clock() ?? 0) : performance.now() - start;
      const e = emotionAt(frames, t);
      if (e !== shown.current) show(e);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [frames, clock]);
  return emotion;
}
