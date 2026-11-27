import type { NextConfig } from "next";

// Cache Components is intentionally OFF: almost every Happy Vendors page is
// auth-gated and reads the Supabase session cookie per request, so there is
// little to prerender. See CLAUDE.md Section 22 (Assumptions).
const nextConfig: NextConfig = {
  // sharp / unpdf / pdf-lib run only on the server; don't bundle them.
  serverExternalPackages: ["sharp", "unpdf", "pdf-lib"],
  experimental: {
    // Phase 3 test upload page posts up to 4 × 10 MB files through a server action.
    // (On Vercel the platform caps bodies at ~4.5 MB; the Phase 6 wizard uploads straight to Storage.)
    serverActions: { bodySizeLimit: "45mb" },
    proxyClientMaxBodySize: "45mb",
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
