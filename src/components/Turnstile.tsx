"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Cloudflare Turnstile: proves a guest sign-in comes from a person, so
 * scripts can't make guest accounts by the thousand. Supabase checks the token
 * (Authentication → Attack Protection → CAPTCHA; only guest and password
 * sign-ins need one, Google sign-in doesn't).
 *
 * Runs as "interaction-only": most people never see it; a suspicious browser
 * gets a checkbox. Without NEXT_PUBLIC_TURNSTILE_SITE_KEY it's off and
 * getToken() gives undefined, so local setups without CAPTCHA keep working.
 */

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || undefined;
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** How long a sign-in waits for the check before giving up. */
const TOKEN_TIMEOUT_MS = 30_000;

type TurnstileApi = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      appearance?: "always" | "execute" | "interaction-only";
      callback: (token: string) => void;
      "error-callback": () => void;
      "expired-callback": () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptLoad: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  scriptLoad ??= new Promise((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("The human check didn't load.")));
    script.onerror = () => {
      scriptLoad = null; // allow a retry
      reject(new Error("Couldn't load the human check. Check your connection or ad blocker."));
    };
    document.head.appendChild(script);
  });
  return scriptLoad;
}

/**
 * A Turnstile widget for one form. Put `ref` on an empty element where the
 * checkbox may appear; call getToken() when submitting (it waits for the check
 * if it hasn't finished), then reset() afterwards: each token works once.
 */
export function useTurnstile(action: string) {
  const ref = useRef<HTMLDivElement>(null);
  const api = useRef<TurnstileApi | null>(null);
  const widget = useRef<string | null>(null);
  const token = useRef<string | null>(null);
  const waiters = useRef<((token: string | null) => void)[]>([]);
  const [error, setError] = useState<string | null>(null);

  const settle = useCallback((value: string | null) => {
    token.current = value;
    if (value) for (const w of waiters.current.splice(0)) w(value);
  }, []);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !ref.current) return;
    let cancelled = false;
    const container = ref.current;
    loadTurnstile().then(
      (t) => {
        if (cancelled) return;
        api.current = t;
        widget.current = t.render(container, {
          sitekey: TURNSTILE_SITE_KEY!,
          action,
          appearance: "interaction-only",
          callback: (value) => {
            setError(null);
            settle(value);
          },
          "error-callback": () => {
            settle(null);
            setError("The human check failed. Reload the page and try again.");
          },
          "expired-callback": () => settle(null),
        });
      },
      (e: Error) => !cancelled && setError(e.message),
    );
    return () => {
      cancelled = true;
      if (widget.current) api.current?.remove(widget.current);
      widget.current = null;
    };
  }, [action, settle]);

  /** The token for this submit: undefined when CAPTCHA is off. */
  const getToken = useCallback(async (): Promise<string | undefined> => {
    if (!TURNSTILE_SITE_KEY) return undefined;
    if (token.current) return token.current;
    const value = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), TOKEN_TIMEOUT_MS);
      waiters.current.push((v) => {
        clearTimeout(timer);
        resolve(v);
      });
    });
    if (!value) throw new Error("Couldn't confirm you're human. Reload the page and try again.");
    return value;
  }, []);

  /** Gets a fresh token for the next submit. */
  const reset = useCallback(() => {
    token.current = null;
    if (widget.current) api.current?.reset(widget.current);
  }, []);

  return { ref, getToken, reset, error, enabled: Boolean(TURNSTILE_SITE_KEY) };
}
