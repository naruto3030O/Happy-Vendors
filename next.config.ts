import type { NextConfig } from "next";

// Cache Components is intentionally OFF: almost every Happy Vendors page is
// auth-gated and reads the Supabase session cookie per request, so there is
// little to prerender. See CLAUDE.md Section 22 (Assumptions).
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
