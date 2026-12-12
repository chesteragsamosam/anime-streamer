import { Overlay } from "@/components/overlay/Overlay";

import { NeonOverlay } from "@/components/overlay/NeonOverlay";

type Search = Promise<{ preview?: string; bg?: string; fit?: string; layout?: string; demo?: string; avatar?: string }>;

/**
 * OBS Browser Source: http://127.0.0.1:3000/overlay  (Width 1920, Height 1080)
 *   ?preview=1  muted, used by the admin dashboard's preview
 *   ?bg=0       transparent stage (no room background), to layer over other OBS sources
 *   ?fit=1      scales the 1920×1080 stage to the window
 */
export default async function OverlayPage({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  if (q.layout === "neon") return <NeonOverlay motion={q.avatar === "motion"} demo={q.demo === "1"} preview={q.preview === "1"} backdrop={q.bg !== "0"} fit={q.fit === "1"} />;
  return <Overlay preview={q.preview === "1"} backdrop={q.bg !== "0"} fit={q.fit === "1"} />;
}
