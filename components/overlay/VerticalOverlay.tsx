"use client";

import type { ReactNode } from "react";
import type { StreamState } from "@/shared/types";
import { SvgBoard } from "./SvgBoard";
import { ReviewTag } from "./ReviewTag";
import { useReviewFrame } from "./useReviewFrame";
import { PlayerRow } from "./PlayerCard";
import { Chibi } from "./Chibi";
import { Avatar } from "./Avatar";
import { AlertToast } from "./Alerts";
import { AnnouncementBar } from "./AnnouncementBar";
import { MusicPlayer } from "./Music";
import { GameSounds } from "./GameSounds";
import { NextGameCard, useFitScale, useOverlayFeed } from "./Overlay";

/*
  1080 × 1920 stage for vertical (mobile) streams, laid out like a chess app so phone viewers
  know it at once: the board near the top with each player's bar on their own side of it, her
  webcam underneath. One column, 24px from the edges, 16px between parts. Every position is
  fixed, so the board never moves when something appears.

  y   24 ┌ header: title (or the announcement) · record ┐  88
     128 │ opponent bar                                  │ 116
     260 │ board 1032²                                   │
    1308 │ Trixie bar                                    │ 116
    1440 │ webcam 600 │ play her / who she's answering   │ 456
    1896 └───────────────────────────────────────────────┘

  Left out on purpose: the chat panel (phone apps show their own chat over the bottom of the
  video), head to head, opening, session list, supporter/goal slides and her feelings badge.
  The bottom third is where the apps draw chat and buttons, so it holds nothing you need to read
  to follow the game.
*/
const W = 1080;
const H = 1920;
const EDGE = 24;
const GAP = 16;
const INNER = W - EDGE * 2;
const HEADER_Y = EDGE;
const HEADER_H = 88;
const BAR_H = 116;
const OPP_Y = HEADER_Y + HEADER_H + GAP;
const BOARD_Y = OPP_Y + BAR_H + GAP;
const BOARD = INNER;
const ME_Y = BOARD_Y + BOARD + GAP;
const CAM_Y = ME_Y + BAR_H + GAP;
const CAM_H = H - EDGE - CAM_Y;
const CAM_W = 600;
const SIDE_W = INNER - CAM_W - GAP;
/** The between-games card is drawn for the 864px landscape board; grow it for this one. */
const CARD_SCALE = 1.45;

export function VerticalOverlay({ preview, backdrop, fit }: { preview: boolean; backdrop: boolean; fit: boolean }) {
  const { state, connected, alert, speaking, audioClock, lineEmotion } = useOverlayFeed(preview);
  const scale = useFitScale(fit, W, H);

  const game = state?.game ?? null;
  const trixie = game?.trixieColor ?? "white";
  const opponent = trixie === "white" ? "black" : "white";
  const running = game?.status === "started" && game.clockRunning !== false;
  const inPlay = game?.status === "started" || game?.status === "created";
  const lobby = state?.bot.lobby.kind ?? "waiting";
  // Her after-game review takes the board (only for the game it's about).
  const review = state?.review && state.review.gameId === game?.id ? state.review : null;
  const reviewFrame = useReviewFrame(review, speaking, audioClock);
  const showNext = !review && (!game || (!inPlay && lobby !== "playing" && lobby !== "wrappingUp"));
  const announcing = Boolean(state?.announcement?.on && state.announcement.text.trim());
  const voiced = speaking?.output === "text" ? null : speaking;

  return (
    <div
      className={`relative overflow-hidden font-sans text-jacket ${backdrop ? "stage-bg" : ""}`}
      style={{ width: W, height: H, transform: fit ? `scale(${scale})` : undefined, transformOrigin: "top left" }}
    >
      {/* ── Header: who this is, or the announcement while one is on; her record ── */}
      <div className="absolute flex" style={{ left: EDGE, top: HEADER_Y, width: INNER, height: HEADER_H, gap: GAP }}>
        {announcing ? (
          <AnnouncementBar announcement={state?.announcement} large />
        ) : (
          <div className="panel flex min-w-0 flex-1 items-center gap-4 pl-3 pr-6">
            <Chibi name="smug" size={64} round={0.32} />
            <div className="truncate font-pop text-[42px] font-bold leading-none tracking-tight">
              <span className="text-pop">Trixie</span> plays chess
            </div>
          </div>
        )}
        <div className="panel flex shrink-0 items-center gap-2.5 px-3">
          {!connected && (
            <span className="chip !text-[18px] !text-alarm">
              <span className="h-2.5 w-2.5 rounded-full bg-alarm" style={{ animation: "signal 900ms ease-in-out infinite" }} />
              offline
            </span>
          )}
          <Score label="W" value={state?.record.wins ?? 0} look="tip" />
          <Score label="L" value={state?.record.losses ?? 0} look="jacket" />
          <Score label="D" value={state?.record.draws ?? 0} look="hair" />
        </div>
      </div>

      {/* ── Opponent, above the board (their side of it) ── */}
      <div className="panel tone-jacket absolute flex items-center p-0" style={{ left: EDGE, top: OPP_Y, width: INNER, height: BAR_H }}>
        <div className="w-full">
          <PlayerRow
            size="lg"
            player={game?.[opponent]}
            color={opponent}
            isTrixie={false}
            toMove={game?.turn === opponent}
            running={running}
            clockAt={game?.clockAt ?? 0}
            info={game?.opponentInfo}
          />
        </div>
      </div>

      {/* ── Board, with the between-games card and alerts on top ── */}
      <div className="absolute" style={{ left: EDGE, top: BOARD_Y, width: BOARD, height: BOARD }}>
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
        {review && reviewFrame && <ReviewTag title={review.title} frame={reviewFrame} orientation={trixie} scale={CARD_SCALE} />}
        {showNext && state && (
          <div className="absolute inset-0 flex items-center justify-center">
            {/* A finished game stays on the board, faded behind the card. */}
            {game && <div className="absolute inset-0 rounded-[18px]" style={{ background: "rgb(248 249 250 / 62%)", backdropFilter: "blur(2px)" }} />}
            <div style={{ transform: `scale(${CARD_SCALE})` }}>
              <NextGameCard state={state} />
            </div>
          </div>
        )}
        <div className="absolute inset-x-0 flex justify-center" style={{ top: 40, transform: `scale(${CARD_SCALE})`, transformOrigin: "top center" }}>
          <AlertToast alert={alert} />
        </div>
      </div>

      {/* ── Trixie, below the board (her side of it) ── */}
      <div className="panel tone-tip absolute flex items-center p-0" style={{ left: EDGE, top: ME_Y, width: INNER, height: BAR_H }}>
        <div className="w-full">
          <PlayerRow
            size="lg"
            player={game?.[trixie] ?? { name: "Trixie_Tal", title: "BOT" }}
            color={trixie}
            isTrixie
            toMove={game?.turn === trixie}
            running={running}
            clockAt={game?.clockAt ?? 0}
          />
        </div>
      </div>

      {/* ── Webcam, and next to it how to play her (or who she's answering) ── */}
      <div className="absolute" style={{ left: EDGE, top: CAM_Y, width: CAM_W, height: CAM_H }}>
        <Avatar emotion={lineEmotion ?? state?.mood ?? "neutral"} speech={voiced} clock={audioClock} captionSize={32} />
      </div>
      <div className="absolute" style={{ left: EDGE + CAM_W + GAP, top: CAM_Y, width: SIDE_W, height: CAM_H }}>
        <SideCard state={state} reply={voiced?.replyTo ?? null} replyKey={voiced?.id} />
      </div>

      {/* Silent unless this page is the sound source (?audio=1). */}
      <MusicPlayer music={state?.music} talking={Boolean(speaking)} enabled={!preview} />
      <GameSounds game={state?.game} volume={state?.music?.sfx ?? 0} enabled={!preview} />
    </div>
  );
}

const SCORE_LOOK = {
  tip: { bg: "linear-gradient(135deg, #A9D6F8, #6CB4EE)", fg: "#23252A" },
  jacket: { bg: "linear-gradient(135deg, #3A3D45, #23252A)", fg: "#F8F9FA" },
  hair: { bg: "#FFFFFF", fg: "#5A606B" },
} as const;

function Score({ label, value, look }: { label: string; value: number; look: keyof typeof SCORE_LOOK }) {
  const l = SCORE_LOOK[look];
  return (
    <div className="flex h-[64px] items-center gap-2 rounded-[18px] px-4" style={{ background: l.bg, color: l.fg }}>
      <span className="font-pop text-[38px] font-bold leading-none tabular-nums">{value}</span>
      <span className="text-[18px] font-extrabold uppercase tracking-[0.14em] opacity-80">{label}</span>
    </div>
  );
}

/**
 * Beside her webcam. While she answers someone in chat: who, and what they said, so the reply
 * makes sense. Otherwise: how to play her, and who's next.
 */
function SideCard({ state, reply, replyKey }: { state: StreamState | null; reply: { displayName: string; text: string } | null; replyKey?: string }) {
  if (reply) {
    return (
      <Card key={`reply-${replyKey}`} eyebrow="Replying to" icon="singing">
        <div className="truncate font-pop text-[32px] font-bold leading-tight text-tip-deep">@{reply.displayName}</div>
        <p className="mt-2 line-clamp-5 text-[28px] font-semibold leading-[1.3] text-jacket">{reply.text}</p>
      </Card>
    );
  }
  if (!state) return null;
  const chat = state.viewerQueue.settings.open;
  const account = state.bot.mode !== "off" ? state.bot.account : undefined;
  const { current, entries } = state.viewerQueue;
  if (!chat && !account) return null;
  return (
    <Card key="play" eyebrow="Play Trixie" icon="wink">
      {chat ? (
        <>
          <p className="text-[26px] font-semibold leading-snug text-jacket-mute">Type in chat</p>
          <p className="mt-1.5 break-words rounded-xl px-3 py-1.5 font-mono text-[26px] font-bold leading-snug text-hair" style={{ background: "#23252A" }}>
            !challenge YourLichessName
          </p>
          {account && (
            <p className="mt-3 text-[22px] font-semibold leading-snug text-jacket-mute">
              or challenge <b className="text-tip-deep">@{account}</b> on Lichess
            </p>
          )}
        </>
      ) : (
        <p className="text-[28px] font-semibold leading-snug text-jacket">
          Challenge <b className="text-tip-deep">@{account}</b> on Lichess
        </p>
      )}
      {(current || entries.length > 0) && (
        <div className="mt-6 border-t border-jacket/10 pt-4 text-[24px] font-semibold leading-snug text-jacket">
          {current ? (
            <>
              Now: <b className="text-tip-deep">{current.lichessName}</b>
            </>
          ) : (
            <>
              Next up: <b className="text-tip-deep">{entries[0].twitchName}</b>
              {entries.length > 1 && <span className="text-jacket-mute"> +{entries.length - 1}</span>}
            </>
          )}
        </div>
      )}
    </Card>
  );
}

function Card({ eyebrow, icon, children }: { eyebrow: string; icon: "singing" | "wink"; children: ReactNode }) {
  return (
    <div className="panel tone-tip flex h-full flex-col p-6" style={{ animation: "fade-up 260ms cubic-bezier(0.2, 0.9, 0.3, 1) both" }}>
      <div className="mb-4 flex items-center gap-3">
        <Chibi name={icon} size={52} round={0.5} style={{ boxShadow: "0 0 0 2px #FFFFFF" }} />
        <span className="panel-eyebrow !text-[20px]">{eyebrow}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-center pb-6">{children}</div>
    </div>
  );
}
