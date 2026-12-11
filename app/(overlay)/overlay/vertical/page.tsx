import { VerticalOverlay } from "@/components/overlay/VerticalOverlay";

type Search = Promise<{ preview?: string; bg?: string; fit?: string; audio?: string }>;

/**
 * Vertical (9:16) layout for mobile viewers.
 * OBS Browser Source: http://127.0.0.1:3000/overlay/vertical  (Width 1080, Height 1920)
 *   ?audio=1    play her voice, music and game sounds here. Leave it off while the landscape
 *               /overlay also runs (e.g. a vertical canvas in the same OBS): that one plays the
 *               sound, and two would echo. Without it this page runs muted, like the preview.
 *   ?preview=1  muted, for the admin dashboard
 *   ?bg=0       transparent stage (no room background)
 *   ?fit=1      scales the 1080×1920 stage to the window
 */
export default async function VerticalOverlayPage({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const silent = q.preview === "1" || q.audio !== "1";
  return <VerticalOverlay preview={silent} backdrop={q.bg !== "0"} fit={q.fit === "1"} />;
}
