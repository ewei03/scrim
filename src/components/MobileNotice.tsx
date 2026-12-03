"use client";

import { useState, useSyncExternalStore } from "react";
import { extensionInstalled } from "@/lib/extension";

/** Dismissed for this visit (comes back next time the site is opened). */
const DISMISSED = "scrim-mobile-notice-dismissed";

/**
 * Phones and tablets: mobile Chrome (and Safari) can't run extensions, so
 * results there can't be captured automatically. iPadOS reports itself as a
 * Mac, so a touch-screen "Mac" counts too.
 */
function isMobile(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent)) return true;
  return /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1;
}

const noSubscribe = () => () => {};

/**
 * A warning across the top on mobile devices: the Chrome extension, which
 * submits results by itself, isn't available there. Hidden if the extension
 * is installed after all (some mobile browsers can run it).
 */
export function MobileNotice() {
  // Only known in the browser: the server renders nothing.
  const show = useSyncExternalStore(
    noSubscribe,
    () => isMobile() && !extensionInstalled() && sessionStorage.getItem(DISMISSED) === null,
    () => false,
  );
  const [dismissed, setDismissed] = useState(false);
  if (!show || dismissed) return null;
  return (
    <div className="mobile-notice" role="status">
      <p>
        <strong>Heads up:</strong> you won&apos;t get the full Scrim experience on mobile. Your results submit automatically
        through a Chrome extension, so here you&apos;ll have to enter them yourself.
      </p>
      <button
        className="btn btn-small"
        aria-label="Dismiss"
        onClick={() => {
          sessionStorage.setItem(DISMISSED, "1");
          setDismissed(true);
        }}
      >
        ✕
      </button>
    </div>
  );
}
