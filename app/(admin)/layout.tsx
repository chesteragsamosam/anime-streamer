import type { Metadata } from "next";
import type { ReactNode } from "react";
import { outfit } from "@/lib/fonts";
import "../globals.css";

export const metadata: Metadata = { title: "Trixie · Control room" };

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={outfit.variable} style={{ colorScheme: "light" }}>
      <body className="min-h-screen bg-cloud font-sans text-ink antialiased" style={{ fontSize: "1.03125rem", lineHeight: 1.65 }}>
        {children}
      </body>
    </html>
  );
}
