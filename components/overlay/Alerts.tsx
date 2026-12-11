"use client";

import type { StreamAlert } from "@/shared/types";
import { Chibi, type ChibiName } from "./Chibi";

/** Blue cards for everyday alerts; her black jacket for the big ones (subs, raids, Super Chats, members). */
const BLUE = "linear-gradient(120deg, #A9D6F8, #6CB4EE 45%, #3D97E0)";
const JACKET = "linear-gradient(120deg, #3A3D45, #23252A 60%, #1F6FB8)";
const LOOK: Record<StreamAlert["kind"], { label: string; icon: ChibiName; fill: string; dark: boolean }> = {
  follow: { label: "New follower", icon: "hearts", fill: BLUE, dark: false },
  sub: { label: "New subscriber", icon: "starry", fill: JACKET, dark: true },
  raid: { label: "Raid", icon: "shocked", fill: JACKET, dark: true },
  challenge: { label: "Challenge", icon: "grin", fill: BLUE, dark: false },
  superchat: { label: "Super Chat", icon: "flustered", fill: JACKET, dark: true },
  member: { label: "New member", icon: "starry", fill: JACKET, dark: true },
  gift: { label: "Gift", icon: "singing", fill: BLUE, dark: false },
  info: { label: "Heads up", icon: "curious", fill: "linear-gradient(120deg, #FFFFFF, #EAF4FD 50%, #CFE6FA)", dark: false },
};

export function AlertToast({ alert }: { alert: StreamAlert | null }) {
  if (!alert) return null;
  const look = LOOK[alert.kind];
  return (
    <div
      key={alert.id}
      className={`relative flex items-center gap-5 rounded-panel px-7 py-5 ${look.dark ? "text-hair" : "text-jacket"}`}
      style={{
        background: look.fill,
        animation: "pop-in 380ms cubic-bezier(0.2, 1.4, 0.4, 1) both",
        boxShadow: "0 0 0 3px #FFFFFF, 0 12px 32px rgb(35 37 42 / 22%)",
      }}
    >
      <Chibi name={look.icon} size={72} round={0.3} style={{ boxShadow: "0 0 0 3px #FFFFFF, 0 4px 14px rgb(35 37 42 / 25%)", animation: "pop-in 420ms cubic-bezier(0.2, 1.4, 0.4, 1) 120ms both" }} />
      <div>
        <div className={`font-pop text-[15px] font-semibold uppercase tracking-[0.18em] ${look.dark ? "text-tip" : "text-jacket/75"}`}>{look.label}</div>
        <div className="font-pop text-[32px] font-bold leading-tight">{alert.title}</div>
        {alert.detail && <div className="text-[17px] font-semibold opacity-80">{alert.detail}</div>}
      </div>
    </div>
  );
}
