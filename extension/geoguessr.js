// Runs on geoguessr.com. GeoGuessr keeps the Daily Challenge on its server,
// so this asks the site's own API (signed in, as the page itself does) whether
// today's is finished, and sends the result to the background worker.
//
// Checks happen at load, when the page changes (it's a single-page app),
// every 10 s while a challenge is open and every minute otherwise, and stop
// once today's result is found.
(function () {
  const ON_CHALLENGE_MS = 10000;
  const ELSEWHERE_MS = 60000;
  let found = [];
  let busy = false;
  let lastCheck = 0;
  let lastHref = "";

  async function getJson(path) {
    const res = await fetch(path, { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!res.ok) return null; // 404: not played yet; 401: signed out.
    return res.json().catch(() => null);
  }

  async function refresh() {
    busy = true;
    lastCheck = Date.now();
    try {
      const me = await getJson("/api/v3/challenges/daily-challenges/me");
      if (!me) return;
      const today = await getJson("/api/v3/challenges/daily-challenges/today");
      const game = today?.token ? await getJson(`/api/v3/challenges/${encodeURIComponent(today.token)}/game`) : null;
      const profile = await getJson("/api/v3/profiles");
      found = ScrimGeoguessr.findFinishedGames({ today, me, game, profile });
    } catch (e) {
      console.debug("[Scrim]", "geoguessr: couldn't check the Daily Challenge:", e);
    } finally {
      busy = false;
    }
  }

  function find() {
    const today = String(ScrimGeoguessr.todaysNumber());
    const done = found.some((g) => g.puzzle === today);
    const moved = location.href !== lastHref;
    lastHref = location.href;
    const wait = location.pathname.startsWith("/challenge/") ? ON_CHALLENGE_MS : ELSEWHERE_MS;
    if (!busy && !done && (moved || Date.now() - lastCheck > wait)) refresh();
    return found;
  }

  ScrimContent.watch({
    game: "geoguessr",
    find,
    key: (g) => `${g.puzzle}:${g.rounds ? g.rounds.join(",") : g.total}`,
    toResult: ScrimGeoguessr.toResult,
    shareText: ScrimGeoguessr.shareText,
    label: () => "Today's GeoGuessr Daily",
    score: ScrimGeoguessr.formatScore,
    today: () => String(ScrimGeoguessr.todaysNumber()),
  });
})();
