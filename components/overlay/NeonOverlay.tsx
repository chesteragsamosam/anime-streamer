"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { squareAt, type Side } from "@/shared/board-svg";
import { NEON_COMMANDS } from "@/shared/neon-commands";
import type { ChatMessage, GameView, PlayerView, ViewerQueueView } from "@/shared/types";
import { useFitScale, useOverlayFeed } from "./Overlay";
import { SvgBoard } from "./SvgBoard";
import { Avatar } from "./Avatar";
import { MotionAvatar } from "./MotionAvatar";
import { ChatPanel } from "./ChatPanel";
import { Caption } from "./Caption";
import { formatClock, usePlayerClock } from "./PlayerCard";
import { AlertToast } from "./Alerts";
import { MusicPlayer } from "./Music";
import { GameSounds } from "./GameSounds";
import { ReviewTag } from "./ReviewTag";
import { useReviewFrame } from "./useReviewFrame";
import css from "./NeonLayout.module.css";

const A = "/neon-overlay";
const W = 1920, H = 1080;
// The reference was 1672 × 941. Fixed 1080p OBS stage with optional fit-to-window.
const x = (value: number) => value * W / 1672;
const y = (value: number) => value * H / 941;
const area = (left: number, top: number, width: number, height: number): CSSProperties => ({
  left: x(left), top: y(top), width: x(width), height: y(height),
});
const steps = [0, 1, 2, 3, 4, 5, 6, 7];

function Art({ name, className }: { name: string; className?: string }) {
  // A local supplied PNG, not a network request to a third-party CDN.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`${A}/${name}.png`} alt="" className={className} />;
}

/** Measure in layout pixels, not transformed screen pixels when the preview uses ?fit=1. */
function Marquee({ identity, kind, children }: { identity: string; kind: "name" | "queue"; children: ReactNode }) {
  const lane = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const original = useRef<HTMLSpanElement>(null);
  const copy = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const view = lane.current, row = track.current, first = original.current, duplicate = copy.current;
    if (!view || !row || !first || !duplicate) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let animation: Animation | undefined, lastWidth = -1, lastReduced: boolean | undefined, stale = false;
    const fit = (force = false) => {
      if (stale || (!force && lastWidth === view.clientWidth && lastReduced === motion.matches)) return;
      lastWidth = view.clientWidth; lastReduced = motion.matches;
      animation?.cancel(); animation = undefined; duplicate.hidden = true;
      view.dataset.staticEllipsis = "false";
      if (kind === "name") {
        const maximum = 42, minimum = 31;
        row.style.fontSize = `${maximum}px`;
        const adjusted = Math.max(minimum, Math.min(maximum, maximum * (view.clientWidth - 2) / Math.max(1, first.offsetWidth)));
        row.style.fontSize = `${adjusted}px`;
      }
      const over = first.offsetWidth > view.clientWidth + 1;
      view.dataset.overflow = String(over);
      if (!over) return;
      if (motion.matches) { view.dataset.staticEllipsis = "true"; return; }
      duplicate.hidden = false;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const distance = first.offsetWidth + gap;
      const hold = kind === "name" ? 1800 : 0;
      const duration = hold + (distance / (kind === "name" ? 26 : 67)) * 1000;
      animation = row.animate(
        [{ transform: "translateX(0)", offset: 0 },
         { transform: "translateX(0)", offset: hold / duration },
         { transform: `translateX(-${distance}px)`, offset: 1 }],
        { duration, iterations: Infinity, easing: "linear" },
      );
    };
    const refresh = () => fit();
    const observer = new ResizeObserver(refresh);
    observer.observe(view);
    motion.addEventListener("change", refresh);
    void document.fonts.ready.then(() => fit(true));
    fit(true);
    return () => { stale = true; animation?.cancel(); observer.disconnect(); motion.removeEventListener("change", refresh); };
  }, [identity, kind]);
  return (
    <div ref={lane} className={`${css.lane} ${kind === "name" ? css.nameLane : css.queueWindow}`} data-marquee={kind}>
      <div ref={track} className={css.track}>
        <span ref={original}>{children}</span><span ref={copy} hidden aria-hidden="true">{children}</span>
      </div>
    </div>
  );
}

function Player({ player, color, yours, live, active, clockAt, frozen = false }: { player?: PlayerView; color: Side; yours: boolean; live: boolean; active: boolean; clockAt: number; frozen?: boolean }) {
  const name = player?.name ?? (yours ? "Trixie" : "Waiting for opponent");
  const remaining = usePlayerClock(player?.clockMs, live && active && !frozen, clockAt);
  const badge = color === "black" ? "black_king_badge" : "white_king_badge";
  return <div className={`${css.player} ${yours ? css.local : ""}`} data-player={color}>
    <Art name={badge} />
    <div className={css.playerIdentity} title={name}>
      <Marquee identity={name} kind="name">{name}</Marquee>
      <div className={css.playerLabel}>
        {live && active && <span className={css.turnDot}>●</span>}
        {color === "black" ? "Black" : "White"}{live && active ? " to move" : player?.title ? ` • ${player.title}` : ""}
      </div>
    </div>
    <div className={css.clock} data-active={live && active} data-low={remaining !== undefined && remaining < 20_000} aria-label={`${color} clock`}>
      {remaining === undefined ? "–:––" : formatClock(remaining)}
    </div>
  </div>;
}

function Footer({ queue }: { queue?: ViewerQueueView }) {
  const [index, setIndex] = useState(0);
  const open = queue?.settings.open ?? false;
  const commands = open ? NEON_COMMANDS : NEON_COMMANDS.filter(([cmd]) => cmd !== "!challenge");
  useEffect(() => {
    const t = setInterval(() => setIndex((v) => v + 1), 10_000);
    return () => clearInterval(t);
  }, []);
  const [command, detail] = commands[index % commands.length];
  const waiting = queue?.entries ?? [];
  const identity = JSON.stringify(waiting.map((entry) => [entry.id, entry.lichessName]));
  return <div className={`${css.region} ${css.footer}`} style={area(63, 857, 1546, 68)}>
    <div className={css.command}><Art name="gamepad" /><span className={css.commandLabel}>In chat:</span><strong>{command}</strong><span className={css.commandDetail}>{detail}</span></div>
    <span className={css.queueLabel}><Art name="queue_people" />Queue ({waiting.length})</span>
    <Marquee kind="queue" identity={identity}>
      {waiting.length ? waiting.map((entry, i) => <span className={css.queueEntry} key={entry.id}><small>{i + 1}</small>{entry.lichessName}</span>) :
        <span>{open ? "No one waiting yet" : "Queue closed"}</span>}
    </Marquee>
  </div>;
}

type Feed = ReturnType<typeof useOverlayFeed>;
const sampleGame: GameView = {
  id: "preview", trixieColor: "white", turn: "black", moves: ["h3"], status: "started", clockRunning: false,
  white: { name: "Trixie", title: "BOT", clockMs: 92_000 }, black: { name: "KnightOwl", clockMs: 106_000 },
  fen: "r1bq1rk1/bpp2ppp/p1np1n2/4p3/4P3/1BPP1N1P/PP3PP1/RNBQR1K1 b - - 0 9", lastMove: "h2h3", clockAt: 0,
};
const sampleChat: ChatMessage[] = [
  { id: "one", user: "leo", displayName: "Leo", text: "I'm up next!", badges: [], ts: 0 },
  { id: "two", user: "mina", displayName: "Mina", text: "How do I join?", badges: [], ts: 0 },
  { id: "three", user: "trixie", displayName: "Trixie", text: "Use !challenge, Chess Friends.", badges: ["trixie"], ts: 0 },
];
const sampleQueue: ViewerQueueView = {
  current: null, settings: { auto: false, open: true, limitSec: 180, incrementSec: 2, rated: false, waitSec: 60 },
  entries: ["Leo", "RookFan"].map((name) => ({ id: name, twitchUser: name, twitchName: name, lichessName: name, at: 0 })),
};

function NeonStage({ feed, demo = false, backdrop, fit, preview, motion }: Options & { feed?: Feed; demo?: boolean }) {
  const scale = useFitScale(fit, W, H);
  const state = feed?.state, game = demo ? sampleGame : state?.game;
  const yours = game?.trixieColor ?? "white", other = yours === "white" ? "black" : "white";
  const live = game?.status === "started" && game.clockRunning !== false;
  const marker = Boolean(demo || live);
  const activeSpeech = feed?.speaking ?? null;
  const review = state?.review && state.review.gameId === game?.id ? state.review : null;
  const frame = useReviewFrame(review, activeSpeech, feed?.audioClock);
  const size = Math.round(x(651));
  const emotion = feed?.lineEmotion ?? state?.mood ?? "neutral";
  return <main className={css.stage} style={{ transform: fit ? `scale(${scale})` : undefined }} aria-label={demo ? "Trixie neon demo with sample data" : "Trixie neon overlay"}>
    {backdrop && <div className={css.backdrop} aria-hidden />}
    <div className={css.trim} aria-hidden />
    <div className={`${css.region} ${css.score}`} style={area(71, 13, 1530, 103)}>
      <Player player={game?.[other]} color={other} yours={false} live={marker} frozen={demo} active={game?.turn === other} clockAt={game?.clockAt ?? 0} />
      <Art name="vs_crown" className={css.vs} />
      <Player player={game?.[yours]} color={yours} yours live={marker} frozen={demo} active={game?.turn === yours} clockAt={game?.clockAt ?? 0} />
    </div>
    <div className={`${css.region} ${css.board}`} style={{ left: x(65), top: y(153) }}>
      <SvgBoard size={size} skin="neon" fen={frame?.fen ?? game?.fen} orientation={yours}
        lastMove={frame ? frame.lastMove : game?.lastMove} arrows={frame?.arrows} marks={frame?.marks}
        check={!frame && game && /[+#]$/.test(game.moves.at(-1) ?? "") ? game.turn : false} />
      {frame && review && <ReviewTag title={review.title} frame={frame} orientation={yours} />}
    </div>
    <div className={`${css.region} ${css.coords} ${css.ranks}`} style={area(31, 153, 30, 651)} aria-hidden>
      {steps.map((k) => <span key={k}>{squareAt(0, k, yours)[1]}</span>)}
    </div>
    <div className={`${css.region} ${css.coords} ${css.files}`} style={{ ...area(65, 807, 651, 32), gridTemplateColumns: "repeat(8,1fr)" }} aria-hidden>
      {steps.map((k) => <span key={k}>{squareAt(k, 7, yours)[0]}</span>)}
    </div>
    <div className={`${css.region} ${css.hero}`} style={area(723, 139, 744, 638)}>
      {motion ? <MotionAvatar emotion={emotion} speech={activeSpeech} clock={feed?.audioClock} reviewKey={review?.speech}
        onMove={Boolean(game?.status === "started" && game.turn === yours)} /> :
        demo ? <Art name="trixie_chair_cutout" className={css.still} /> :
        <Avatar frameless emotion={emotion} speech={activeSpeech?.output === "text" ? null : activeSpeech} clock={feed?.audioClock} />}
    </div>
    <div className={`${css.region} ${css.nameplate}`} style={area(745, 696, 282, 66)}>Trixie <Art name="small_crown" /> <Art name="blue_slashes" /></div>
    <div className={`${css.region} ${css.chat}`} style={area(1328, 178, 320, 510)}>
      <ChatPanel transparent messages={demo ? sampleChat : state?.chat ?? []} highlightId={activeSpeech?.replyTo?.id} />
    </div>
    <div className={`${css.region} ${css.caption}`} style={area(762, 768, 839, 58)}>
      {demo ? <p className={css.sampleCaption}>Chess Friends, use !challenge to join the queue.</p> :
        <Caption neon speech={activeSpeech} clock={feed?.audioClock} size={27} />}
    </div>
    <Footer queue={demo ? sampleQueue : state?.viewerQueue} />
    {feed && <>
      <div className={css.region} style={area(68, 163, 642, 625)}><AlertToast alert={feed.alert} /></div>
      <MusicPlayer music={state?.music} talking={Boolean(activeSpeech)} enabled={!preview} />
      <GameSounds game={state?.game} volume={state?.music?.sfx ?? 0} enabled={!preview} />
    </>}
  </main>;
}

type Options = { preview: boolean; backdrop: boolean; fit: boolean; motion: boolean };
function ConnectedNeon(props: Options) {
  const feed = useOverlayFeed(props.preview);
  return <NeonStage feed={feed} {...props} />;
}

/** Demo mounts no socket or player. Live mode uses the same feed as the existing overlay. */
export function NeonOverlay({ demo, ...props }: Options & { demo: boolean }) {
  return demo ? <NeonStage demo {...props} /> : <ConnectedNeon {...props} />;
}
