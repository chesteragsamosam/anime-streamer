import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The overlay is loaded by OBS on the same machine; no image optimisation needed for avatar PNGs.
  images: { unoptimized: true },
};

export default nextConfig;
