import type { NextConfig } from "next";

// Local-first dashboard: every API route reads ~/CV on each request, so Cache
// Components (which can prerender GET handlers at build time) is left off.
const nextConfig: NextConfig = {
  experimental: {
    // proxy.ts guards /api, and the proxy buffers request bodies (10 MB by default). Interview Review uploads interview
    // audio (up to 200 MB, enforced by the route) to Gemini / OpenAI, so allow that size through.
    proxyClientMaxBodySize: "210mb",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
