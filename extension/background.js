// Holds the connection to Scrim and submits results.
const CONFIG_KEYS = ["token", "supabaseUrl", "supabaseKey", "scrimOrigin", "userId", "displayName"];
/**
 * Everything tied to the connected account: its connection and the results
 * seen for it. Kept across accounts: "installId" (this browser's id, for games
 * played signed out of the game), "lastUserId" and "switchedAt" (see "pair"),
 * and "savedResults" (see stashResults).
 */
const ACCOUNT_KEYS = [...CONFIG_KEYS, "results"];
/** About two days of every game. */
const MAX_RESULTS = 30;
/** Saved results of a disconnected account are dropped once its newest is this old. */
const SAVED_RESULTS_MS = 3 * 86400000;

// What this build may talk to, read from the manifest (the store build drops
// localhost). Chrome's "http://localhost/*" matches any port, so hosts are
// compared by protocol and hostname.
const MANIFEST = chrome.runtime.getManifest();
const hostOf = (pattern) => {
  const u = new URL(pattern.replace(/\*$/, ""));
  return `${u.protocol}//${u.hostname}`;
};
/** Pages of the Scrim site: the ones the bridge script runs on. */
const SITE_HOSTS = new Set(
  MANIFEST.content_scripts.filter((cs) => cs.js.includes("scrim-bridge.js")).flatMap((cs) => cs.matches.map(hostOf)),
);
/** Supabase projects results may be sent to: a host permission that's Supabase (or local, for development). */
const API_HOSTS = new Set(
  MANIFEST.host_permissions.map(hostOf).filter((h) => /^https:\/\/[a-z0-9-]+\.supabase\.co$|^http:\/\/(localhost|127\.0\.0\.1)$/.test(h)),
);
const isAllowed = (url, hosts) => {
  try {
    return hosts.has(hostOf(url));
  } catch {
    return false;
  }
};

// Connecting and disconnecting only come from the Scrim site (via the bridge).
// Anything else could point the extension at another server or account.
const SITE_ONLY = new Set(["pair", "unpair"]);
/** Set (to true) when the player turns off opening games in background tabs; kept across accounts. */
const SYNC_OFF_KEY = "backgroundSyncOff";

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const fromSite = sender.id === chrome.runtime.id && isAllowed(sender.url ?? "", SITE_HOSTS);
  if (SITE_ONLY.has(msg?.type) && !fromSite) {
    sendResponse({ ok: false, error: "Connect the extension from the Scrim website." });
    return false;
  }
  // The site's origin comes from the page the message came from, not the message.
  if (fromSite) msg = { ...msg, scrimOrigin: new URL(sender.url).origin };
  if (msg?.type === "is-check-tab") msg = { type: msg.type, tabId: sender.tab?.id };
  handle(msg).then(
    (reply) => {
      sendResponse(reply);
      if (msg.type === "result") visits.get(sender.tab?.id)?.();
    },
    (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }),
  );
  return true; // respond asynchronously
});

// Chrome doesn't add content scripts to tabs that were already open when the
// extension was installed or updated, so add them now.
chrome.runtime.onInstalled.addListener(() => {
  injectIntoOpenTabs().catch(() => {});
});

async function handle(msg) {
  switch (msg.type) {
    case "pair": {
      const { token, supabaseUrl, supabaseKey, scrimOrigin, userId, displayName } = msg;
      if (!token || !supabaseUrl || !supabaseKey) return { ok: false, error: "Missing pairing details" };
      if (!isAllowed(supabaseUrl, API_HOSTS)) return { ok: false, error: "That server isn't one Scrim uses" };
      // Results seen for someone else stay theirs: a different account (or a
      // connection too old to say whose it was) starts with only its own,
      // saved from when it was last connected here (none if it never was).
      const before = await chrome.storage.local.get(["token", "userId", "lastUserId"]);
      if (!before.userId || before.userId !== userId) {
        await stashResults();
        await restoreResults(userId);
      }
      // Switching from one Scrim account to another in this browser: games
      // already finished here are the previous person's. Remember today's
      // puzzle for each game; anything up to it that's already finished when
      // its page is read doesn't count (see submitResult). A first connection
      // (or the same account again) catches up instead.
      const previousUser = before.userId ?? before.lastUserId;
      const switched = (Boolean(previousUser) && previousUser !== userId) || (Boolean(before.token) && !before.userId);
      if (switched) {
        await chrome.storage.local.set({ switchedAt: Object.fromEntries(CATCH_UP.map((g) => [g.game, g.today()])) });
      }
      // The token this replaces stops working, so a copy of it can't post scores.
      if (before.token && before.token !== token) await disconnectToken();
      await chrome.storage.local.set({ token, supabaseUrl, supabaseKey, scrimOrigin, userId, displayName, lastUserId: userId });
      // Anything played before connecting gets submitted now: results already
      // seen, then today's games that finished while nothing was watching.
      const synced = await syncAll();
      if (!switched) catchUp().catch(() => {});
      return { ok: true, ...synced };
    }
    case "unpair":
      // Signing out keeps this account's results for when it signs in here
      // again (so a crew joined then still gets today's scores); deleting the
      // account forgets them.
      if (msg.forget) await forgetResults();
      else await stashResults();
      await disconnectToken();
      await chrome.storage.local.remove(ACCOUNT_KEYS);
      return { ok: true };
    case "status": {
      const c = await chrome.storage.local.get(["token", "userId", "displayName"]);
      return { ok: true, connected: Boolean(c.token), userId: c.userId ?? null, displayName: c.displayName ?? null };
    }
    case "result":
      return submitResult(msg.game, msg.result, msg.raw, msg.account ?? null, msg.atLoad === true);
    case "sync":
      return { ok: true, ...(await syncAll()) };
    case "is-check-tab":
      // Asked by a game page: whether it's a tab a catch-up opened.
      return { ok: true, checkTab: visits.has(msg.tabId) };
    case "catch-up":
      // From the popup: e.g. today's games were played on a phone, signed in
      // to the same game accounts as this browser. One already running (e.g.
      // from connecting) may have checked a game before it was finished: let it
      // end, then check again. Asked for, so it runs even with syncing off.
      await catchingUp?.catch(() => {});
      await catchUp({ force: true });
      return { ok: true };
    case "sync-off":
      // "Turn off" on the syncing warning, or the popup's switch: stop opening
      // games in background tabs, including any check under way.
      await chrome.storage.local.set({ [SYNC_OFF_KEY]: true });
      for (const finish of visits.values()) finish();
      await hideCatchUpNotice();
      return { ok: true };
    case "rankings": {
      const reply = await callRpc("extension_rankings", {});
      return reply.ok ? { ok: true, rows: reply.body ?? [] } : reply;
    }
    case "games": {
      // The games your crews play, for the popup's Play tab.
      const reply = await callRpc("extension_games", {});
      return reply.ok ? { ok: true, rows: reply.body ?? [] } : reply;
    }
    case "results": {
      // Today's results from the server, wherever they were played. The popup
      // says which puzzle is today's for each game.
      const reply = await callRpc("extension_results", { p_puzzles: msg.puzzles ?? {} });
      return reply.ok ? { ok: true, rows: reply.body ?? [] } : reply;
    }
    default:
      return { ok: false, error: `Unknown message: ${msg.type}` };
  }
}

async function getResults() {
  return (await chrome.storage.local.get("results")).results ?? {};
}

/**
 * Files the connected account's results under its user id ("savedResults"),
 * before it's disconnected or another account connects. They're its own games
 * (submitted to its crews), so if it connects here again they come back:
 * crews it joins in the meantime still get them, and the switch guard (see
 * "pair") doesn't take them for the previous person's. Accounts not seen for
 * a few days are dropped.
 */
async function stashResults() {
  const { userId, results, savedResults } = await chrome.storage.local.get(["userId", "results", "savedResults"]);
  const saved = { ...(savedResults ?? {}) };
  if (userId && results && Object.keys(results).length) saved[userId] = prune(results);
  const cutoff = Date.now() - SAVED_RESULTS_MS;
  for (const [id, kept] of Object.entries(saved)) {
    if (!Object.values(kept).some((r) => (r.seenAt ?? 0) > cutoff)) delete saved[id];
  }
  await chrome.storage.local.set({ savedResults: saved });
}

/** Makes an account's saved results (if any) the current ones, as it connects. */
async function restoreResults(userId) {
  const { savedResults } = await chrome.storage.local.get("savedResults");
  const saved = { ...(savedResults ?? {}) };
  const mine = (userId && saved[userId]) || {};
  if (userId) delete saved[userId];
  await chrome.storage.local.set({ results: mine, savedResults: saved });
}

/** Drops the connected account's results for good (the account was deleted). */
async function forgetResults() {
  const { userId, savedResults } = await chrome.storage.local.get(["userId", "savedResults"]);
  if (!userId || !savedResults?.[userId]) return;
  const saved = { ...savedResults };
  delete saved[userId];
  await chrome.storage.local.set({ savedResults: saved });
}

async function submitResult(game, result, raw, account, atLoad) {
  const results = await getResults();
  const key = `${game}:${result.puzzle}`;
  const previous = results[key];
  const isNew = !previous;
  if (isNew && atLoad && (await finishedBeforeSwitch(game, result.puzzle))) {
    return { ok: true, beforeSwitch: true, crews: [], isNew };
  }
  const player = previous?.player ?? (await playerId(game, account));
  results[key] = { game, result, raw, player, seenAt: previous?.seenAt ?? Date.now(), crews: previous?.crews ?? [] };
  const reply = await callSubmit(game, result, raw, player);
  if (reply.ok && reply.notYours) {
    // Someone else's game: nothing to keep.
    delete results[key];
    await chrome.storage.local.set({ results });
    return { ok: true, notYours: true, crews: [], isNew };
  }
  let newlyVoided = false;
  if (reply.ok) {
    const wasVoided = results[key].crews.some((c) => c.outcome === "voided");
    results[key].crews = mergeCrews(results[key].crews, reply.crews);
    newlyVoided = !wasVoided && reply.crews.some((c) => c.outcome === "voided");
  }
  await chrome.storage.local.set({ results: prune(results) });
  return { ...reply, isNew, newlyVoided };
}

/** Re-submit recent results, e.g. after joining a crew or a crew picking a game. The server is idempotent. */
async function syncAll() {
  const results = await getResults();
  let submitted = 0;
  for (const [key, entry] of Object.entries(results)) {
    const reply = await callSubmit(entry.game, entry.result, entry.raw, entry.player ?? null);
    if (!reply.ok) return { submitted, error: reply.error };
    if (reply.notYours) {
      delete results[key];
      continue;
    }
    entry.crews = mergeCrews(entry.crews ?? [], reply.crews);
    submitted += reply.crews.filter((c) => c.outcome === "submitted").length;
  }
  await chrome.storage.local.set({ results });
  return { submitted };
}

/** Whether a game is from before this browser last switched Scrim accounts (today's puzzle then, or earlier). */
async function finishedBeforeSwitch(game, puzzle) {
  const { switchedAt } = await chrome.storage.local.get("switchedAt");
  const limit = switchedAt?.[game];
  return limit !== undefined && Number(puzzle) <= Number(limit);
}

/**
 * Who played a game, for the server's one-game-one-account check: the game
 * account it was played on, or this browser when played signed out. Hashed,
 * so Scrim never sees the game account itself.
 */
async function playerId(game, account) {
  const family = ["wordle", "connections", "strands"].includes(game) ? "nyt" : game;
  const who = account ? `${family}:${account}` : `browser:${await installId()}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`scrim-player:${who}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A random id for this browser's copy of the extension, made once. */
async function installId() {
  const { installId } = await chrome.storage.local.get("installId");
  if (installId) return installId;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ installId: id });
  return id;
}

async function callSubmit(game, result, raw, player) {
  const args = { p_game: game, p_result: result, p_raw: raw ?? null };
  if (player) args.p_player = player;
  const reply = await callRpc("extension_submit", args);
  if (!reply.ok) return reply;
  const crews = reply.body ?? [];
  if (crews.some((c) => c.outcome === "not-yours")) return { ok: true, notYours: true, crews: [] };
  return { ok: true, crews };
}

/**
 * Revokes the stored token on the server, so it stops working even if a copy
 * of it is still around. Best effort: unpairing goes ahead offline, and the
 * server expires unused tokens anyway.
 */
async function disconnectToken() {
  const c = await chrome.storage.local.get(["token", "supabaseUrl", "supabaseKey"]);
  if (!c.token || !isAllowed(c.supabaseUrl ?? "", API_HOSTS)) return;
  try {
    await fetch(`${c.supabaseUrl}/rest/v1/rpc/extension_disconnect`, {
      method: "POST",
      headers: { apikey: c.supabaseKey, Authorization: `Bearer ${c.supabaseKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_token: c.token }),
    });
  } catch {
    // Offline: the token expires on its own after 90 days unused.
  }
}

/** Calls a token-authorised RPC. Signs the extension out if the token was revoked. */
async function callRpc(fn, args) {
  const c = await chrome.storage.local.get(["token", "supabaseUrl", "supabaseKey"]);
  if (!c.token) return { ok: false, error: "not-connected" };
  let res;
  try {
    res = await fetch(`${c.supabaseUrl}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: {
        apikey: c.supabaseKey,
        Authorization: `Bearer ${c.supabaseKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_token: c.token, ...args }),
    });
  } catch {
    return { ok: false, error: "Couldn't reach Scrim. Check your connection." };
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const error = body?.message ?? `HTTP ${res.status}`;
    if (/not connected/i.test(error)) {
      // The token was revoked: keep the results in case this account connects again.
      await stashResults();
      await chrome.storage.local.remove(ACCOUNT_KEYS);
      return { ok: false, error: "not-connected" };
    }
    return { ok: false, error };
  }
  return { ok: true, body };
}

/**
 * The server's reply lists every crew you're in that plays this game, so it
 * replaces the stored list: deleted or left crews drop out.
 */
function mergeCrews(previous, next) {
  const before = new Map(previous.map((c) => [c.crew_code, c]));
  // Keep "submitted" once it happened while later calls report "already",
  // but not once the crew owner voids it.
  return next.map((c) =>
    c.outcome === "already" && before.get(c.crew_code)?.outcome === "submitted" ? before.get(c.crew_code) : c,
  );
}

function prune(results) {
  const entries = Object.entries(results).sort((a, b) => b[1].seenAt - a[1].seenAt);
  return Object.fromEntries(entries.slice(0, MAX_RESULTS));
}

// ---------------------------------------------------------------------------
// Catching up on games finished before the extension was connected
// ---------------------------------------------------------------------------

// A game's saved progress can only be read from its own page, so for each game
// with no result yet for today's puzzle, read it from an open tab or, failing
// that, open the page briefly in a background tab.
const CATCH_UP = [
  { game: "wordle", url: "https://www.nytimes.com/games/wordle/index.html", today: () => localDays(2021, 6, 19) },
  { game: "connections", url: "https://www.nytimes.com/games/connections", today: () => localDays(2023, 6, 11) },
  { game: "strands", url: "https://www.nytimes.com/games/strands", today: () => localDays(2024, 3, 3) },
  { game: "krillion", url: "https://krillion.io/", today: () => newYorkDays(2026, 7, 15) },
  { game: "contexto", url: "https://contexto.me/en/", today: () => localDays(2022, 9, 18) },
  { game: "costcodle", url: "https://costcodle.com/", today: () => localDays(2026, 11, 9) },
  { game: "costcodleclassic", url: "https://costcodle.com/", today: () => localDays(2023, 9, 19) },
  { game: "poople", url: "https://poople.io/", today: () => poopleDays() },
  { game: "minicrossword", url: "https://minicrossword.com/", today: () => localDays(2026, 6, 21) },
  { game: "minicrosswordhard", url: "https://minicrossword.com/hard", today: () => localDays(2026, 6, 21) },
  { game: "worldle", url: "https://worldle.teuteuf.fr/", today: () => localDays(2022, 1, 21) },
  { game: "globle", url: "https://globle-game.com/", today: () => localDays(2022, 1, 1) },
  { game: "waffle", url: "https://wafflegame.net/daily", today: () => utcDays(2022, 1, 21) },
  { game: "nerdle", url: "https://nerdlegame.com/", today: () => utcDays(2022, 1, 19) },
  { game: "perceptle", url: "https://perceptle.com/", today: () => localDays(2026, 7, 17) },
  { game: "minecraftdle", url: "https://minecraftdle.com/blocks", today: () => zoneDays("Europe/Madrid", 2026, 11, 9) },
  { game: "minecraftdleitem", url: "https://minecraftdle.com/items", today: () => zoneDays("Europe/Madrid", 2026, 11, 9) },
  { game: "minecraftdlemob", url: "https://minecraftdle.com/mobs", today: () => zoneDays("Europe/Madrid", 2026, 11, 9) },
  { game: "angledle", url: "https://angledle.com/", today: () => angledleDays() },
  // Kept on GeoGuessr's server, so a page load finds a game played anywhere (signed in).
  { game: "geoguessr", url: "https://www.geoguessr.com/daily-challenges", today: () => utcDays(2022, 1, 1) },
  // TimeGuessr isn't here: its finished daily is only kept in the tab it was played in.
];
const VISIT_TIMEOUT_MS = 20000;
/** Tab id -> resolves the visit early once that tab reports a result. */
const visits = new Map();
/** The catch-up in progress, so a second request waits for it instead of starting another. */
let catchingUp = null;

function catchUp({ force = false } = {}) {
  catchingUp ??= checkEachGame(force).finally(() => {
    catchingUp = null;
  });
  return catchingUp;
}

/** Whether the player turned off opening games in background tabs. */
async function syncIsOff() {
  return (await chrome.storage.local.get(SYNC_OFF_KEY))[SYNC_OFF_KEY] === true;
}

async function checkEachGame(force) {
  try {
    for (const g of CATCH_UP) {
      // Turned off (before or during this check): open no more tabs.
      if (!force && (await syncIsOff())) break;
      const results = await getResults();
      if (results[`${g.game}:${g.today()}`]) continue;
      const scripts = contentScriptsFor(g.url);
      if (!scripts) continue;
      const open = await chrome.tabs.query({ url: scripts.matches });
      if (open.length) {
        // Its content script reports a finished game by itself; make sure it's there.
        await inject(open[0].id, scripts.js);
      } else {
        await showCatchUpNotice();
        await visitInBackground(g.url);
      }
    }
  } finally {
    await hideCatchUpNotice();
  }
}

// While tabs open and close by themselves, say why on the page the player is
// looking at (when the extension may run there, e.g. the Scrim site) and on
// the opened tab itself, in case they switch to it.
const CATCH_UP_TITLE = "Syncing your scores";
const CATCH_UP_BODY = "Scrim is opening each game in a background tab to update your scores for today.";
const CHECK_TAB_TITLE = "Opened by Scrim";
const CHECK_TAB_BODY = "Scrim opened this tab to collect today's score - it will close by itself shortly. Avoid interacting with this page.";
/** The tab showing the catch-up notice, if any. */
let noticeTabId = null;

async function showCatchUpNotice() {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  if (!active?.id || visits.has(active.id)) return;
  if (noticeTabId !== null && noticeTabId !== active.id) await hideCatchUpNotice();
  noticeTabId = active.id;
  await chrome.scripting
    .executeScript({ target: { tabId: active.id }, func: renderNotice, args: [CATCH_UP_TITLE, CATCH_UP_BODY, true] })
    .catch(() => {}); // a page the extension can't run on
}

async function hideCatchUpNotice() {
  if (noticeTabId === null) return;
  const tabId = noticeTabId;
  noticeTabId = null;
  await chrome.scripting.executeScript({ target: { tabId }, func: renderNotice, args: [null, null] }).catch(() => {});
}

// A tab the catch-up opened has loaded: label it.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== "complete" || !visits.has(tabId)) return;
  chrome.scripting
    .executeScript({ target: { tabId }, func: renderNotice, args: [CHECK_TAB_TITLE, CHECK_TAB_BODY, true] })
    .catch(() => {});
});

/**
 * Runs in the page: shows a lasting warning in the bottom right, styled like
 * the result notices (scrim-content.js), or removes it when title is null.
 * With canTurnOff, a "Turn off" link stops the syncing for good (it can be
 * turned back on in the popup). Must be self-contained.
 */
function renderNotice(title, body, canTurnOff) {
  document.querySelector("[data-scrim-catchup]")?.remove();
  if (title === null) return;
  const host = document.createElement("div");
  host.dataset.scrimCatchup = "";
  host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      .t{font:14px/1.4 ui-monospace,Menlo,Consolas,monospace;background:#fff4d6;color:#1c1b19;
         border:2px solid #1c1b19;box-shadow:3px 3px 0 #1c1b19;padding:10px 14px;max-width:320px;cursor:pointer}
      .h{font-weight:700;letter-spacing:.06em;font-size:12px;color:#ff5b1f}
      .ti{font-weight:700;margin:2px 0}
      .off{font:inherit;font-weight:700;display:inline;margin:0;padding:0;border:0;background:none;color:#1c1b19;
           text-decoration:underline;cursor:pointer}
      .off:hover{color:#ff5b1f}
      .off:focus-visible{outline:2px dashed #ff5b1f;outline-offset:2px}
    </style>
    <div class="t" role="alert"><div class="h">SCRIM ⚠</div><div class="ti"></div><div class="b"></div></div>`;
  shadow.querySelector(".ti").textContent = title;
  shadow.querySelector(".b").textContent = body;
  if (canTurnOff) {
    const off = document.createElement("button");
    off.type = "button";
    off.className = "off";
    off.textContent = "Turn off";
    off.title = "Stop Scrim opening games in background tabs. Turn it back on from the extension's popup.";
    off.addEventListener("click", (e) => {
      e.stopPropagation();
      host.remove();
      chrome.runtime.sendMessage({ type: "sync-off" }).catch(() => {});
    });
    // At the end of the message, on its last line.
    shadow.querySelector(".b").append(" ", off);
  }
  host.addEventListener("click", () => host.remove());
  document.body.appendChild(host);
}

async function visitInBackground(url) {
  const tab = await chrome.tabs.create({ url, active: false });
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, VISIT_TIMEOUT_MS);
    visits.set(tab.id, () => {
      clearTimeout(timer);
      // Give the notice a moment, then close.
      setTimeout(resolve, 500);
    });
  });
  visits.delete(tab.id);
  await chrome.tabs.remove(tab.id).catch(() => {});
}

async function injectIntoOpenTabs() {
  for (const cs of chrome.runtime.getManifest().content_scripts ?? []) {
    for (const tab of await chrome.tabs.query({ url: cs.matches })) await inject(tab.id, cs.js);
  }
}

function inject(tabId, files) {
  return chrome.scripting.executeScript({ target: { tabId }, files }).catch(() => {});
}

function contentScriptsFor(url) {
  return (chrome.runtime.getManifest().content_scripts ?? []).find((cs) => cs.matches.some((m) => matchesPattern(m, url)));
}

/** Chrome match patterns here only use "*" as a wildcard. */
function matchesPattern(pattern, url) {
  const parts = pattern.split("*");
  if (!url.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (const part of parts.slice(1)) {
    const i = url.indexOf(part, at);
    if (i === -1) return false;
    at = i + part.length;
  }
  const last = parts[parts.length - 1];
  return parts.length > 1 ? last === "" || url.endsWith(last) : at === url.length;
}

/** Today's puzzle number for games numbered by the player's local date. */
function localDays(y, m, d) {
  const now = new Date();
  return String(Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 86400000));
}

/** Today's puzzle number for games numbered by the UTC date. */
function utcDays(y, m, d) {
  const now = new Date();
  return String(Math.round((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(y, m - 1, d)) / 86400000));
}

/** Poople has one puzzle worldwide, changing at 08:00 UTC; #0 was 2025-08-14. */
function poopleDays() {
  return String(Math.floor((Date.now() - 8 * 3600000 - Date.UTC(2025, 7, 14)) / 86400000));
}

/** Today's puzzle number for games numbered by the New York date. */
function newYorkDays(y, m, d) {
  return zoneDays("America/New_York", y, m, d);
}

/** Today's puzzle number for games numbered by the date in one time zone. */
function zoneDays(timeZone, y, m, d) {
  const [zy, zm, zd] = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date()).split("-").map(Number);
  return String(Math.round((Date.UTC(zy, zm - 1, zd) - Date.UTC(y, m - 1, d)) / 86400000));
}

/** Angledle numbers days from 2022-01-01 by local date, but its day starts at 6 am. */
function angledleDays() {
  const now = new Date();
  if (now.getHours() < 6) now.setDate(now.getDate() - 1);
  return String(Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(2022, 0, 1)) / 86400000));
}
