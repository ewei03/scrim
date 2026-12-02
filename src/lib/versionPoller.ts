/**
 * Polls a cheap version (crew_version, 0051) and calls onChange only when it
 * moves, instead of re-reading everything on a timer.
 *
 * - Only while the page is visible; coming back to it checks at once.
 * - A version that can't be read (offline, a blip) is skipped, not a change.
 * - Every `maxStaleMs` it calls onChange anyway: a backstop for anything the
 *   version doesn't cover.
 */
export type VersionPollerOptions = {
  fetchVersion: () => Promise<string | null>;
  onChange: () => void;
  intervalMs: number;
  maxStaleMs: number;
  isVisible?: () => boolean;
  /** Calls back when the page's visibility changes; returns an unsubscribe. */
  onVisibilityChange?: (callback: () => void) => () => void;
  now?: () => number;
};

const NOT_READ = Symbol("not read");

export function startVersionPoller({
  fetchVersion,
  onChange,
  intervalMs,
  maxStaleMs,
  isVisible = () => document.visibilityState === "visible",
  onVisibilityChange = (cb) => {
    document.addEventListener("visibilitychange", cb);
    return () => document.removeEventListener("visibilitychange", cb);
  },
  now = Date.now,
}: VersionPollerOptions): () => void {
  let last: string | null | typeof NOT_READ = NOT_READ;
  let lastChange = now();
  let running = false;
  let stopped = false;

  const changed = () => {
    lastChange = now();
    onChange();
  };

  async function check() {
    if (stopped || running || !isVisible()) return;
    running = true;
    try {
      let version: string | null;
      try {
        version = await fetchVersion();
      } catch {
        return; // can't tell: try again next time
      }
      if (stopped) return;
      const moved = last !== NOT_READ && version !== last;
      last = version;
      if (moved || now() - lastChange >= maxStaleMs) changed();
    } finally {
      running = false;
    }
  }

  check();
  const timer = setInterval(check, intervalMs);
  const unsubscribe = onVisibilityChange(check);
  return () => {
    stopped = true;
    clearInterval(timer);
    unsubscribe();
  };
}
