import type { QueueRole, QueueSource } from "@/shared/types";
import { ROLE_LABEL, SOURCE_LABEL } from "@/shared/queue-tags";
import { TWITCH_PATH, YOUTUBE_PATH } from "./Social";

/** Each role's chip colours (Anonymous and Viewer stay quiet; supporters stand out). */
const ROLE_LOOK: Record<QueueRole, { bg: string; fg: string }> = {
  anonymous: { bg: "#EEF0F3", fg: "#5A606B" },
  viewer: { bg: "#EAF4FD", fg: "#1F6FB8" },
  follower: { bg: "#CFE6FA", fg: "#1F6FB8" },
  gifter: { bg: "linear-gradient(135deg, #FFE8A3, #FFC94D)", fg: "#6B4A00" },
  sub: { bg: "linear-gradient(135deg, #C9B6FF, #9146FF)", fg: "#FFFFFF" },
  member: { bg: "linear-gradient(135deg, #9EE6C0, #1E9E5A)", fg: "#FFFFFF" },
};

/** Twitch / YouTube mark, or a knight for a challenge sent straight on Lichess. */
export function SourceBadge({ source, size = 22 }: { source: QueueSource; size?: number }) {
  const icon = Math.round(size * 0.64);
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, background: source === "lichess" ? "#23252A" : "#FFFFFF", boxShadow: "0 0 0 1.5px #CFE6FA" }}
      title={SOURCE_LABEL[source]}
    >
      {source === "lichess" ? (
        <span className="leading-none text-white" style={{ fontSize: icon }} aria-label="Lichess">
          ♞︎
        </span>
      ) : (
        <svg viewBox="0 0 24 24" width={icon} height={icon} role="img" aria-label={SOURCE_LABEL[source]} fill={source === "youtube" ? "#FF0000" : "#9146FF"}>
          <path d={source === "youtube" ? YOUTUBE_PATH : TWITCH_PATH} />
        </svg>
      )}
    </span>
  );
}

export function RoleChip({ role, size = 12 }: { role: QueueRole; size?: number }) {
  const look = ROLE_LOOK[role];
  return (
    <span
      className="shrink-0 rounded-md px-1.5 py-px font-extrabold uppercase leading-[1.35] tracking-[0.08em]"
      style={{ background: look.bg, color: look.fg, fontSize: size }}
    >
      {ROLE_LABEL[role]}
    </span>
  );
}

/** Where they came from and who they are. Older entries without tags count as Twitch viewers. */
export function QueueTag({ source, role, size = 22 }: { source?: QueueSource; role?: QueueRole; size?: number }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <SourceBadge source={source ?? "twitch"} size={size} />
      <RoleChip role={role ?? (source === "lichess" ? "anonymous" : "viewer")} size={Math.round(size * 0.55)} />
    </span>
  );
}
