import { describe, expect, it } from "vitest";
import { buildCsp } from "./csp";

const SUPABASE = "https://abcdefgh.supabase.co";

/** The policy as directive → values. */
function parse(policy: string) {
  return Object.fromEntries(
    policy.split(";").map((d) => {
      const [name, ...values] = d.trim().split(/\s+/);
      return [name, values];
    }),
  ) as Record<string, string[]>;
}

const prod = parse(buildCsp({ supabaseUrl: SUPABASE, dev: false }));

describe("content security policy", () => {
  it("only lets scripts load from Scrim and Google sign-in", () => {
    expect(prod["script-src"]).toEqual(["'self'", "'unsafe-inline'", "https://accounts.google.com/gsi/client"]);
    expect(prod["object-src"]).toEqual(["'none'"]);
  });

  it("only lets the page talk to Scrim, its Supabase project and Google sign-in", () => {
    expect(prod["connect-src"]).toEqual([
      "'self'",
      SUPABASE,
      "wss://abcdefgh.supabase.co",
      "https://accounts.google.com/gsi/",
    ]);
    // Images and fonts can't be used to send data elsewhere either.
    expect(prod["img-src"]).toEqual(["'self'", "data:", "blob:"]);
    expect(prod["font-src"]).toEqual(["'self'"]);
    expect(prod["default-src"]).toEqual(["'self'"]);
  });

  it("has no wildcards anywhere", () => {
    for (const values of Object.values(prod)) {
      for (const v of values) expect(v).not.toMatch(/\*|^https?:$|^wss?:$/);
    }
  });

  it("stops framing, <base> hijacking and forms posting elsewhere", () => {
    expect(prod["frame-ancestors"]).toEqual(["'none'"]);
    expect(prod["base-uri"]).toEqual(["'self'"]);
    expect(prod["form-action"]).toEqual(["'self'"]);
    expect(prod["frame-src"]).toEqual(["https://accounts.google.com/gsi/"]);
    expect(prod["upgrade-insecure-requests"]).toEqual([]);
  });

  it("uses only the Supabase origin, never a path or junk", () => {
    const p = parse(buildCsp({ supabaseUrl: `${SUPABASE}/rest/v1/`, dev: false }));
    expect(p["connect-src"]).toContain(SUPABASE);
    const junk = parse(buildCsp({ supabaseUrl: "javascript:alert(1)", dev: false }));
    expect(junk["connect-src"]).toEqual(["'self'", "https://accounts.google.com/gsi/"]);
    const missing = parse(buildCsp({ supabaseUrl: undefined, dev: false }));
    expect(missing["connect-src"]).toEqual(["'self'", "https://accounts.google.com/gsi/"]);
  });

  it("allows eval and plain http only in development", () => {
    expect(prod["script-src"]).not.toContain("'unsafe-eval'");
    const dev = parse(buildCsp({ supabaseUrl: "http://127.0.0.1:54321", dev: true }));
    expect(dev["script-src"]).toContain("'unsafe-eval'");
    expect(dev["connect-src"]).toEqual(expect.arrayContaining(["http://127.0.0.1:54321", "ws://127.0.0.1:54321"]));
    expect(dev["upgrade-insecure-requests"]).toBeUndefined();
  });

  it("allows Cloudflare Turnstile only when a site key is set", () => {
    expect(JSON.stringify(prod)).not.toContain("challenges.cloudflare.com");
    const p = parse(buildCsp({ supabaseUrl: SUPABASE, dev: false, turnstile: true }));
    expect(p["script-src"]).toContain("https://challenges.cloudflare.com");
    expect(p["frame-src"]).toContain("https://challenges.cloudflare.com");
    // It runs in its own frame: the page itself still talks only to Scrim, Supabase and Google.
    expect(p["connect-src"]).toEqual(prod["connect-src"]);
  });

  it("allows Vercel's toolbar on preview deployments only", () => {
    expect(JSON.stringify(prod)).not.toContain("vercel.live");
    const preview = parse(buildCsp({ supabaseUrl: SUPABASE, dev: false, preview: true }));
    for (const d of ["script-src", "connect-src", "frame-src"]) expect(preview[d]).toContain("https://vercel.live");
  });
});
