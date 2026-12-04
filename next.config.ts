import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.POX_DIST_DIR || ".next",
};

export default nextConfig;
