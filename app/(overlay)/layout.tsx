import type { Metadata } from "next";
import type { ReactNode } from "react";
import { fredoka, outfit } from "@/lib/fonts";
import "../globals.css";

export const metadata: Metadata = { title: "Trixie · Overlay" };

/** Own root layout so the page background stays transparent for OBS. */
export default function OverlayRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${outfit.variable} ${fredoka.variable}`}>
      <body className="m-0 overflow-hidden bg-transparent font-sans antialiased">{children}</body>
    </html>
  );
}
