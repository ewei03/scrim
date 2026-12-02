import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startVersionPoller } from "./versionPoller";

const INTERVAL = 10_000;
const STALE = 5 * 60_000;

/** A poller over a fake version and visibility, on fake timers. */
function setup(initial: string | null = "1:0") {
  let version: string | null | Error = initial;
  let visible = true;
  let onVisible: (() => void) | null = null;
  const fetchVersion = vi.fn(async () => {
    if (version instanceof Error) throw version;
    return version;
  });
  const onChange = vi.fn();
  const stop = startVersionPoller({
    fetchVersion,
    onChange,
    intervalMs: INTERVAL,
    maxStaleMs: STALE,
    isVisible: () => visible,
    onVisibilityChange: (cb) => {
      onVisible = cb;
      return () => (onVisible = null);
    },
    now: () => Date.now(),
  });
  return {
    fetchVersion,
    onChange,
    stop,
    set: (v: string | null | Error) => (version = v),
    hide: () => (visible = false),
    show: () => {
      visible = true;
      onVisible?.();
    },
    unsubscribed: () => onVisible === null,
  };
}

/** Runs timers forward and lets the fetch promises settle. */
const tick = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
};

describe("version poller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads the version at once, then every interval, without calling onChange while nothing moves", async () => {
    const p = setup();
    await tick(0);
    expect(p.fetchVersion).toHaveBeenCalledTimes(1);
    await tick(INTERVAL * 3);
    expect(p.fetchVersion).toHaveBeenCalledTimes(4);
    expect(p.onChange).not.toHaveBeenCalled();
    p.stop();
  });

  it("calls onChange once when the version moves", async () => {
    const p = setup();
    await tick(0);
    p.set("2:0");
    await tick(INTERVAL);
    expect(p.onChange).toHaveBeenCalledTimes(1);
    await tick(INTERVAL * 2);
    expect(p.onChange).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it("treats losing access (null) as a change", async () => {
    const p = setup();
    await tick(0);
    p.set(null);
    await tick(INTERVAL);
    expect(p.onChange).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it("skips failed reads instead of reporting a change", async () => {
    const p = setup();
    await tick(0);
    p.set(new Error("offline"));
    await tick(INTERVAL * 2);
    expect(p.onChange).not.toHaveBeenCalled();
    // Back with the same version: still nothing new.
    p.set("1:0");
    await tick(INTERVAL);
    expect(p.onChange).not.toHaveBeenCalled();
    p.stop();
  });

  it("doesn't poll while hidden, and checks as soon as the page is shown", async () => {
    const p = setup();
    await tick(0);
    p.hide();
    await tick(INTERVAL * 5);
    expect(p.fetchVersion).toHaveBeenCalledTimes(1);
    p.set("2:0");
    p.show();
    await tick(0);
    expect(p.fetchVersion).toHaveBeenCalledTimes(2);
    expect(p.onChange).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it("refreshes anyway after a long quiet spell, as a backstop", async () => {
    const p = setup();
    await tick(STALE - INTERVAL);
    expect(p.onChange).not.toHaveBeenCalled();
    await tick(INTERVAL);
    expect(p.onChange).toHaveBeenCalledTimes(1);
    // ...and the clock starts again from there.
    await tick(INTERVAL * 3);
    expect(p.onChange).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it("stops polling and listening when stopped", async () => {
    const p = setup();
    await tick(0);
    p.stop();
    p.set("9:9");
    await tick(INTERVAL * 3);
    expect(p.fetchVersion).toHaveBeenCalledTimes(1);
    expect(p.onChange).not.toHaveBeenCalled();
    expect(p.unsubscribed()).toBe(true);
  });

  it("never runs two reads at once", async () => {
    let release: (v: string) => void = () => {};
    const fetchVersion = vi.fn(() => new Promise<string>((r) => (release = r)));
    const stop = startVersionPoller({
      fetchVersion,
      onChange: () => {},
      intervalMs: INTERVAL,
      maxStaleMs: STALE,
      isVisible: () => true,
      onVisibilityChange: () => () => {},
    });
    await tick(INTERVAL * 3);
    expect(fetchVersion).toHaveBeenCalledTimes(1);
    release("1:0");
    await tick(INTERVAL);
    expect(fetchVersion).toHaveBeenCalledTimes(2);
    stop();
  });
});
