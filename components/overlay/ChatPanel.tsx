"use client";

import type { ChatMessage } from "@/shared/types";
import { SocialHandle } from "./Social";

const COMMANDS = ["!challenge", "!queue", "!rating", "!help"];

/** One label per chatter, the most important role first. */
const ROLE: { badge: string; label: string; bg: string; fg: string }[] = [
  { badge: "trixie", label: "Trixie", bg: "#12B8E8", fg: "#FFFFFF" },
  { badge: "broadcaster", label: "Host", bg: "#3D97E0", fg: "#FFFFFF" },
  { badge: "moderator", label: "Mod", bg: "#1F6FB8", fg: "#FFFFFF" },
  { badge: "vip", label: "VIP", bg: "#6CB4EE", fg: "#23252A" },
  { badge: "subscriber", label: "Sub", bg: "#23252A", fg: "#F8F9FA" },
  { badge: "member", label: "Member", bg: "#23252A", fg: "#F8F9FA" },
];

/** Twitch colours can be very light; keep names readable on the white panel. */
const NAME_COLORS = ["#1F6FB8", "#23252A", "#2B7FCC", "#4A5260", "#165A99"];
function nameColor(m: ChatMessage) {
  if (m.color && luminance(m.color) < 0.4) return m.color;
  let h = 0;
  for (const ch of m.displayName) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}
function luminance(hex: string) {
  const v = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1];
  if (!v) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ChatPanel({ messages, highlightId, transparent = false }: { messages: ChatMessage[]; highlightId?: string; transparent?: boolean }) {
  const visible = messages.slice(transparent ? -4 : -14);
  return (
    <div className={transparent ? "flex h-full flex-col text-white" : "panel tone-tip flex h-full flex-col p-4"}>
      {/* Where to find her, then the chat itself */}
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        {transparent ? (
          <span className="flex items-center gap-2 text-[24px] font-bold uppercase italic">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/neon-overlay/chat_bubble.png" alt="" width={37} height={28} /> Live chat
          </span>
        ) : <><SocialHandle /><span className="panel-eyebrow shrink-0">Chat</span></>}
      </div>
      <div className={`flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden ${transparent ? "" : "justify-end"}`}>
        {visible.length === 0 && <p className={`text-[19px] font-medium ${transparent ? "text-white" : "text-jacket-mute"}`}>Say hi to Trixie! ♡</p>}
        {visible.map((m) => {
          const hot = m.id === highlightId;
          return (
            <div
              key={m.id}
              className={`[overflow-wrap:anywhere] px-3 py-1.5 leading-snug transition-colors duration-300 ${transparent ? "text-[22px]" : "rounded-xl text-[19px]"}`}
              style={{
                animation: "fade-up 260ms cubic-bezier(0.2, 0.9, 0.3, 1) both",
                background: hot && !transparent ? "linear-gradient(90deg, rgb(108 180 238 / 40%), rgb(108 180 238 / 12%))" : "transparent",
                boxShadow: hot && !transparent ? "inset 4px 0 0 #3D97E0" : undefined,
              }}
            >
              <RoleBadge badges={m.badges} />
              <span className="font-bold" style={{ color: transparent ? "#8ee9ff" : nameColor(m) }}>
                {m.displayName}
              </span>
              <span className={transparent ? "text-white" : "text-jacket-mute"}>: </span>
              <span className={`break-words ${transparent ? "text-white" : "text-jacket"}`}>
                {m.parts
                  ? m.parts.map((p, i) =>
                      p.type === "emote" ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={i} src={p.url} alt={p.text} title={p.text} className="mx-0.5 inline-block h-[1.45em] w-auto align-[-0.35em]" />
                      ) : (
                        <span key={i}>{p.text}</span>
                      ),
                    )
                  : m.text}
              </span>
            </div>
          );
        })}
      </div>
      {!transparent && <div className="mt-3 flex gap-1.5 border-t border-white/70 px-1 pt-3">
        {COMMANDS.map((c) => (
          <span key={c} className="chip !px-2.5 !text-[13px]">
            {c}
          </span>
        ))}
      </div>}
    </div>
  );
}

function RoleBadge({ badges }: { badges: string[] }) {
  const role = ROLE.find((r) => badges.includes(r.badge));
  if (!role) return null;
  return (
    <span
      className="mr-1.5 rounded-md px-1.5 py-0.5 align-middle text-[11px] font-extrabold uppercase tracking-wider"
      style={{ background: role.bg, color: role.fg }}
    >
      {role.label}
    </span>
  );
}
