/**
 * Scrim's Content Security Policy.
 *
 * Scripts can't be locked down with nonces (they need every page rendered
 * per request, which cacheComponents rules out), and Next's inline page data
 * differs per page, so inline scripts stay allowed. What this does limit is
 * where a script injected by an XSS bug could go: no scripts from other
 * sites, and no sending the session anywhere but Scrim, its Supabase project
 * and Google sign-in (fetch, websockets, images, frames, forms).
 *
 * Built from the environment in next.config.ts; kept here so it's testable.
 */

/** Google Identity Services (see GoogleButton). */
const GOOGLE_GSI = "https://accounts.google.com/gsi/";

export type CspOptions = {
  /** NEXT_PUBLIC_SUPABASE_URL: the only API the site talks to. */
  supabaseUrl: string | undefined;
  /** `next dev`: React needs eval for its debugging, and the dev server is plain http. */
  dev: boolean;
  /** A Vercel preview deployment, which shows Vercel's toolbar. */
  preview?: boolean;
  /** NEXT_PUBLIC_TURNSTILE_SITE_KEY is set: guest sign-in loads Cloudflare Turnstile. */
  turnstile?: boolean;
};

/** Cloudflare Turnstile (see Turnstile.tsx): its script and its frame. */
const TURNSTILE = "https://challenges.cloudflare.com";

/** The origin of a URL, or null if it isn't an http(s) URL. */
function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

export function buildCsp({ supabaseUrl, dev, preview = false, turnstile = false }: CspOptions): string {
  const supabase = originOf(supabaseUrl);
  // Supabase realtime and auth use websockets on the same host.
  const supabaseWs = supabase?.replace(/^http/, "ws");
  const vercel = preview ? ["https://vercel.live"] : [];
  const captcha = turnstile ? [TURNSTILE] : [];

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", `${GOOGLE_GSI}client`, ...captcha, ...vercel, ...(dev ? ["'unsafe-eval'"] : [])],
    // React renders style="" attributes, and Google's button brings its own sheet.
    "style-src": ["'self'", "'unsafe-inline'", `${GOOGLE_GSI}style`, ...vercel],
    "img-src": ["'self'", "data:", "blob:", ...vercel],
    "font-src": ["'self'", ...vercel],
    "connect-src": ["'self'", ...(supabase ? [supabase, supabaseWs!] : []), GOOGLE_GSI, ...vercel],
    "frame-src": [GOOGLE_GSI, ...captcha, ...vercel],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };

  const policy = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  // Production is https only; the dev server and a local Supabase are http.
  if (!dev && !supabase?.startsWith("http:")) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}
