import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

// background.js run against a fake Chrome and a fake Scrim server: what
// happens to results already submitted when an account signs out and back in.

const SOURCE = readFileSync(new URL("./background.js", import.meta.url), "utf8");
const MANIFEST = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url), "utf8"));
const SUPABASE = "http://localhost:54321";
const SITE = { id: "scrim-ext", url: "http://localhost:3000/profile" };
const KRILLION_TAB = { id: "scrim-ext", url: "https://krillion.io/", tab: { id: 7 } };

/** Today's Krillion number, as krillion.io and background.js count it (New York date). */
function krillionToday() {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" })
    .format(new Date())
    .split("-")
    .map(Number);
  return String(Math.round((Date.UTC(y, m - 1, d) - Date.UTC(2026, 6, 15)) / 86400000));
}

type Outcome = { crew_code: string; crew_name: string; outcome: string };

/** The server: which crews each user is in (all play Krillion), and their entries. */
function fakeServer() {
  const tokens = new Map<string, string>();
  const crewsOf = new Map<string, string[]>();
  const entries = new Set<string>();
  const submits: { user: string; outcomes: Outcome[] }[] = [];
  let next = 0;
  return {
    submits,
    entries,
    token(user: string) {
      const t = `token-${++next}`;
      tokens.set(t, user);
      return t;
    },
    join(user: string, crew: string) {
      crewsOf.set(user, [...(crewsOf.get(user) ?? []), crew]);
    },
    async fetch(url: string, init: { body: string }) {
      const fn = url.split("/rpc/")[1];
      const body = JSON.parse(init.body);
      const user = tokens.get(body.p_token);
      const reply = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json });
      if (fn === "extension_disconnect") {
        tokens.delete(body.p_token);
        return reply(200, null);
      }
      if (!user) return reply(400, { message: "Extension not connected" });
      if (fn !== "extension_submit") return reply(200, []);
      const outcomes = (crewsOf.get(user) ?? []).map((crew) => {
        const key = `${crew}:${user}:${body.p_game}:${body.p_result.puzzle}`;
        const outcome = entries.has(key) ? "already" : "submitted";
        entries.add(key);
        return { crew_code: crew, crew_name: crew, outcome };
      });
      submits.push({ user, outcomes });
      return reply(200, outcomes);
    },
  };
}

/** Loads background.js with a fake chrome API; returns a way to send it messages. */
function loadExtension(server: ReturnType<typeof fakeServer>, { tabsOpen = true } = {}) {
  const store: Record<string, unknown> = {};
  /** Content scripts the catch-up added to game tabs. */
  const injected: string[] = [];
  /** Background tabs the catch-up opened. */
  const opened: string[] = [];
  let listener: (msg: unknown, sender: unknown, respond: (r: unknown) => void) => void = () => {};
  const event = { addListener: () => {} };
  const chrome = {
    runtime: {
      id: "scrim-ext",
      getManifest: () => MANIFEST,
      onMessage: { addListener: (fn: typeof listener) => (listener = fn) },
      onInstalled: event,
    },
    storage: {
      local: {
        async get(keys: string | string[]) {
          const list = typeof keys === "string" ? [keys] : keys;
          return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
        },
        async set(values: Record<string, unknown>) {
          Object.assign(store, structuredClone(values));
        },
        async remove(keys: string | string[]) {
          for (const k of typeof keys === "string" ? [keys] : keys) delete store[k];
        },
      },
    },
    // Every game is "open in a tab", so a catch-up only injects (nothing to wait for).
    tabs: {
      query: async () => (tabsOpen ? [{ id: 1 }] : []),
      create: async ({ url }: { url: string }) => {
        opened.push(url);
        return { id: 100 + opened.length };
      },
      remove: async () => {},
      onUpdated: event,
    },
    scripting: {
      executeScript: async (opts: { files?: string[] }) => {
        if (opts.files) injected.push(...opts.files);
        return [];
      },
    },
  };
  runInNewContext(SOURCE, {
    chrome,
    fetch: server.fetch,
    crypto: globalThis.crypto,
    TextEncoder,
    URL,
    Intl,
    Date,
    Math,
    console,
    setTimeout,
    clearTimeout,
    structuredClone,
  });
  const send = (msg: Record<string, unknown>, sender: unknown = SITE) =>
    new Promise<Record<string, unknown>>((resolve) => listener(msg, sender, resolve as (r: unknown) => void));
  return {
    store,
    injected,
    opened,
    send,
    pair: (user: string) => send({ type: "pair", token: server.token(user), supabaseUrl: SUPABASE, supabaseKey: "key", userId: user }),
    unpair: (forget = false) => send({ type: "unpair", ...(forget ? { forget } : {}) }),
    sync: () => send({ type: "sync" }),
    /** Krillion's page reports today's finished dive. */
    play: (atLoad = false) =>
      send(
        { type: "result", game: "krillion", result: { puzzle: krillionToday(), points: 300, tiers: "spsxksd" }, raw: "Krillion", atLoad },
        KRILLION_TAB,
      ),
  };
}

const outcomesFor = (server: ReturnType<typeof fakeServer>, crew: string) =>
  server.submits.flatMap((s) => s.outcomes.filter((o) => o.crew_code === crew).map((o) => `${s.user}:${o.outcome}`));

describe("results across signing out and back in", () => {
  let server: ReturnType<typeof fakeServer>;
  let ext: ReturnType<typeof loadExtension>;

  beforeEach(async () => {
    server = fakeServer();
    ext = loadExtension(server);
    server.join("ann", "first");
    await ext.pair("ann");
    await ext.play();
    expect(outcomesFor(server, "first")).toEqual(["ann:submitted"]);
  });

  it("submits a game played before signing out to a crew joined after signing back in", async () => {
    await ext.unpair();
    await ext.pair("ann");
    server.join("ann", "second");
    await ext.sync(); // the crew page asks when it opens
    expect(outcomesFor(server, "second")).toEqual(["ann:submitted"]);
  });

  it("still does after another account used this browser in between", async () => {
    await ext.unpair();
    server.join("bob", "bobs");
    await ext.pair("bob");
    await ext.sync();
    // Bob gets none of Ann's games, even reading them from the page...
    expect(await ext.play(true)).toMatchObject({ beforeSwitch: true });
    expect(outcomesFor(server, "bobs")).toEqual([]);
    await ext.unpair();

    // ...and Ann, back, still has hers: the switch guard doesn't take them for Bob's.
    await ext.pair("ann");
    server.join("ann", "second");
    await ext.sync();
    expect(outcomesFor(server, "second")).toEqual(["ann:submitted"]);
    expect(await ext.play(true)).toMatchObject({ ok: true, isNew: false });
  });

  it("forgets an account's results when it's deleted", async () => {
    await ext.unpair(true);
    await ext.pair("ann");
    server.join("ann", "second");
    await ext.sync();
    expect(outcomesFor(server, "second")).toEqual([]);
    expect(ext.store.savedResults).toEqual({});
  });

  it("drops saved results after a few days", async () => {
    await ext.unpair();
    const saved = ext.store.savedResults as Record<string, Record<string, { seenAt: number }>>;
    for (const r of Object.values(saved.ann)) r.seenAt = Date.now() - 4 * 86400000;
    await ext.pair("bob"); // connecting tidies up
    expect(ext.store.savedResults).toEqual({});
  });
});

describe("background syncing", () => {
  it("checks each game after connecting", async () => {
    const ext = loadExtension(fakeServer());
    await ext.pair("ann");
    await new Promise((r) => setTimeout(r, 50));
    expect(ext.injected.length).toBeGreaterThan(0);
  });

  it("stops the round under way on Turn off, and syncs as usual next time", async () => {
    const ext = loadExtension(fakeServer(), { tabsOpen: false });
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await ext.pair("ann");
    await wait(20);
    expect(ext.opened).toHaveLength(1); // the first game, waiting to load
    await ext.send({ type: "stop-sync" }, KRILLION_TAB);
    await wait(700); // its tab closes; no more open
    expect(ext.opened).toHaveLength(1);
    await ext.pair("ann"); // the next sync
    await wait(20);
    expect(ext.opened).toHaveLength(2);
    await ext.send({ type: "stop-sync" }, KRILLION_TAB);
    await wait(700);
  });
});
