import type { NextConfig } from "next";
import { buildCsp } from "./src/lib/csp";

const csp = buildCsp({
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  dev: process.env.NODE_ENV === "development",
  preview: process.env.VERCEL_ENV === "preview",
  turnstile: Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY),
});

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Security headers on every page. The CSP (src/lib/csp.ts) keeps scripts to
  // Scrim's own, Google sign-in's and Turnstile's, keeps requests to Scrim, its Supabase
  // project and Google sign-in, and stops other sites framing Scrim.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
    ];
  },
  // Old paths, so invite links and bookmarks keep working.
  async redirects() {
    return [
      { source: "/c/:code", destination: "/crew/:code", permanent: true },
      { source: "/me", destination: "/profile", permanent: true },
    ];
  },
};

export default nextConfig;
