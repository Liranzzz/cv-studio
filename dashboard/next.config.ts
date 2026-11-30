import type { NextConfig } from "next";

// Local-first dashboard: every API route reads ~/CV on each request, so Cache
// Components (which can prerender GET handlers at build time) is left off.
const nextConfig: NextConfig = {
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
