"use client";

import { useEffect, useState } from "react";
import type { StreamState } from "@/shared/types";
import type { StreamSocket } from "@/lib/useStream";
import { RedirectUri } from "./twitch";
import { Hint } from "./Hint";

type Props = { state: StreamState; socket: StreamSocket };

/** Connect Trixie's YouTube channel, see which live stream's chat she reads, and the day's API quota. */
export function YouTubePanel({ state, socket }: Props) {
  const yt = state.youtube;
  const service = state.services.youtube;
  const [adminToken, setAdminToken] = useState<string | null>(null);
  useEffect(() => {
    try {
      setAdminToken(localStorage.getItem("trixie-admin-token"));
    } catch {
      // storage blocked
    }
  }, []);
  const connectHref = `/youtube/connect${adminToken ? `?token=${encodeURIComponent(adminToken)}` : ""}`;
  const pct = Math.min(100, Math.round((yt.quotaUsed / yt.quotaDaily) * 100));
  // Each chat read costs 5 units.
  const hoursLeft = Math.max(0, ((yt.quotaDaily - yt.quotaUsed) / 5) * yt.pollSec) / 3600;

  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="col-head">YouTube</h2>
        {yt.channel && (
          <a
            className="text-sm font-semibold underline underline-offset-2"
            href={`https://www.youtube.com/${yt.channel.handle ?? `channel/${yt.channel.id}`}`}
            target="_blank"
            rel="noreferrer"
          >
            {yt.channel.handle ?? yt.channel.title} ↗
          </a>
        )}
      </div>

      {!yt.canConnect ? (
        <div className="space-y-2 text-sm text-mute">
          <p>
            In the{" "}
            <a className="font-semibold text-ink underline underline-offset-2" href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noreferrer">
              Google Cloud console
            </a>{" "}
            enable the YouTube Data API v3, then create an OAuth client ID (Web application) with this Authorized redirect URI:
          </p>
          <RedirectUri uri={yt.redirectUri} />
          <p>
            Put its Client ID and Client Secret in <code>.env</code> as <code>YOUTUBE_CLIENT_ID</code> and <code>YOUTUBE_CLIENT_SECRET</code>, then restart{" "}
            <code>pnpm dev</code>.
          </p>
        </div>
      ) : yt.channel ? (
        <div className="space-y-3">
          <div className="text-[15px]">
            Signed in as <span className="font-semibold">{yt.channel.title}</span>
          </div>
          <div className="text-sm">
            {yt.broadcast ? (
              <>
                <span className="font-semibold text-ink">Live:</span>{" "}
                <a className="underline underline-offset-2" href={`https://www.youtube.com/watch?v=${yt.broadcast.id}`} target="_blank" rel="noreferrer">
                  {yt.broadcast.title || "untitled stream"} ↗
                </a>
                <span className="text-dim"> · reading chat every {yt.pollSec} s</span>
              </>
            ) : (
              <span className="text-mute">Not live. She checks for your live stream every minute.</span>
            )}
          </div>
          {service.state === "error" && <p className="text-sm font-semibold text-[#B3261E]">{service.detail}</p>}

          <div>
            <div className="mb-1 flex justify-between text-sm">
              <span className="font-semibold">API quota today</span>
              <span className="text-mute tabular-nums">
                {yt.quotaUsed.toLocaleString()} / {yt.quotaDaily.toLocaleString()}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-cloud">
              <div className="h-full rounded-full" style={{ width: `${pct}%`, background: pct > 85 ? "#B3261E" : "#1662F0" }} />
            </div>
            <p className="mt-1 text-xs text-dim">
              ~{hoursLeft.toFixed(1)} h of chat left today<Hint>The YouTube API quota resets at midnight Pacific time.</Hint>
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {!yt.broadcast && (
              <button className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:youtubeFind")}>
                Look for live stream now
              </button>
            )}
            <a className="btn btn-quiet btn-sm" href={connectHref}>
              Sign in again
            </a>
            <button className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:youtubeSignOut")}>
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <a className="btn btn-primary w-full justify-center" href={connectHref}>
            Connect YouTube
          </a>
          {service.state === "error" && <p className="text-sm font-semibold text-[#B3261E]">{service.detail}</p>}
          <p className="text-sm text-mute">
            Sign in with the Google account that owns Trixie&apos;s channel. She only reads chat; replies show on the overlay. The OAuth client&apos;s redirect URI
            must be:
          </p>
          <RedirectUri uri={yt.redirectUri} />
        </div>
      )}
      <p className="mt-3 border-t border-line pt-2 text-xs text-dim">
        <span className="font-semibold">Disclosure:</span> say she&apos;s an AI VTuber in the About and stream descriptions.
        <Hint>
          On stream she keeps what she is a mystery, so the channel&apos;s About section and each stream&apos;s description must say
          it plainly (required while she takes Super Chats). Wording is in the README, under YouTube → Disclosure.
        </Hint>
      </p>
    </section>
  );
}
