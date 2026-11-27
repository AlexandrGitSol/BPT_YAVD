import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

const lanAddresses = Object.values(networkInterfaces()).flat().filter((item) => item?.family === "IPv4" && !item.internal).map((item) => item!.address);

const nextConfig: NextConfig = {
  agentRules: false,
  devIndicators: false,
  experimental: { agentUpgrade: false },
  distDir: process.env.SKYLINE_NEXT_DIST_DIR ?? ".next",
  allowedDevOrigins: ["127.0.0.1", ...lanAddresses],
};

export default nextConfig;

