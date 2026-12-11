/** Where to find Trixie: her handle on YouTube and Twitch, shown in the chat header. */
export const HANDLE = "@trixie_tal";

/** Brand marks (simple-icons paths, 24×24). */
export const YOUTUBE_PATH =
  "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z";
export const TWITCH_PATH =
  "M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.43l-3 3v-3H6.857V1.714h13.714Z";

/** The YouTube and Twitch logos, then @trixie_tal. */
export function SocialHandle() {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="flex shrink-0 items-center gap-1.5">
        <BrandMark label="YouTube" path={YOUTUBE_PATH} color="#FF0000" />
        <BrandMark label="Twitch" path={TWITCH_PATH} color="#9146FF" />
      </span>
      <span className="truncate font-pop text-[21px] font-semibold leading-none text-jacket">{HANDLE}</span>
    </span>
  );
}

function BrandMark({ label, path, color }: { label: string; path: string; color: string }) {
  return (
    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white">
      <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" role="img" aria-label={label} fill={color}>
        <path d={path} />
      </svg>
    </span>
  );
}
