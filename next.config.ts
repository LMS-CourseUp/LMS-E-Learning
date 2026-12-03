import type { NextConfig } from "next";
import { resolve } from "node:path";

const requestedDistDir = process.env.NEXT_DIST_DIR;
const distDir = requestedDistDir && /^\.next-[\w-]+$/.test(requestedDistDir) ? requestedDistDir : ".next";

const nextConfig: NextConfig = {
  distDir,
  webpack: (config) => {
    config.module.rules.push({
      test: /\.(?:so|wasm)$/i,
      type: "asset/resource",
    });
    config.resolve.alias = {
      ...config.resolve.alias,
      "worker_threads$": resolve(process.cwd(), "lib/php-wasm-browser-worker-threads.ts"),
    };
    return config;
  },
  turbopack: {
    rules: {
      "*.so": { type: "asset" },
      "*.wasm": { type: "asset" },
    },
    resolveAlias: {
      worker_threads: { browser: "./lib/php-wasm-browser-worker-threads.ts" },
    },
  },
};

export default nextConfig;
