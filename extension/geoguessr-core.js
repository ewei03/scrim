// Pure GeoGuessr helpers shared by the content script and the tests.
// Loaded as a classic content script, so it exposes a global.
//
// From geoguessr.com's code (checked 2026-12-02), all signed-in GETs the site
// makes itself:
// - /api/v3/challenges/daily-challenges/today: { token, date, ... }; the
//   date's day ("2026-12-03T…") is the challenge's day, UTC.
// - /api/v3/challenges/daily-challenges/me: your result on today's challenge,
//   { totalScore, ... }, or 404 if you haven't played it.
// - /api/v3/challenges/<token>/game: your game on it, { state: "finished",
//   player: { id, totalScore: { amount }, guesses: [{ roundScoreInPoints }] } }.
// - /api/v3/profiles: { user: { id } }, the signed-in account.
// Each round is out of 5,000. Only the round scores are sent, not the places;
// the account id is hashed by the background worker before it's sent.
(function (root) {
  const EPOCH_UTC = Date.UTC(2022, 0, 1);
  const DAY_MS = 86400000;
  const ROUNDS = 5;
  const ROUND_MAX = 5000;
  const MAX_SCORE = ROUNDS * ROUND_MAX;

  /** "2026-12-03" -> its number (days since 2022-01-01). */
  function numberFromDate(date) {
    const [y, m, d] = String(date).slice(0, 10).split("-").map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - EPOCH_UTC) / DAY_MS);
  }

  /** Today's number: one challenge worldwide, changing at midnight UTC. */
  function todaysNumber(now = Date.now()) {
    return Math.floor((now - EPOCH_UTC) / DAY_MS);
  }

  /**
   * Today's finished challenge, if any, from the site's own replies (each null
   * if it couldn't be read): `today`, `me`, `game` and `profile` as above.
   */
  function findFinishedGames({ today, me, game, profile }) {
    if (!today || !me || !/^\d{4}-\d{2}-\d{2}/.test(String(today.date ?? ""))) return [];
    const puzzle = numberFromDate(today.date);
    const account = profile?.user?.id ?? game?.player?.id ?? null;
    const total = Number(me.totalScore);
    const guesses = game?.player?.guesses;
    if (game && game.state === "finished" && Array.isArray(guesses) && guesses.length === ROUNDS) {
      const rounds = guesses.map((g) => Number(g?.roundScoreInPoints));
      const sum = rounds.reduce((a, b) => a + b, 0);
      const ok = rounds.every((n) => Number.isInteger(n) && n >= 0 && n <= ROUND_MAX);
      if (ok && (!Number.isFinite(total) || total === sum)) return [{ puzzle: String(puzzle), rounds, account }];
    }
    // The game couldn't be read: the total is enough.
    if (!game && Number.isInteger(total) && total >= 0 && total <= MAX_SCORE) {
      return [{ puzzle: String(puzzle), total, account }];
    }
    return [];
  }

  function toResult(g) {
    if (!g.rounds) return { puzzle: g.puzzle, score: g.total };
    return { puzzle: g.puzzle, score: g.rounds.reduce((a, b) => a + b, 0), rounds: g.rounds };
  }

  function medal(score) {
    return score >= 25000 ? "🌟" : score >= 22500 ? "🥇" : score >= 15000 ? "🥈" : "🥉";
  }

  /** "12/03/2026" (the share's date, as en-US shows it, UTC). */
  function shareDate(puzzle) {
    const d = new Date(EPOCH_UTC + Number(puzzle) * DAY_MS);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`;
  }

  /** Same layout as GeoGuessr's own share with round details on (or without, when they're unknown). */
  function shareText(result) {
    const lines = [`GeoGuessr Daily · ${shareDate(result.puzzle)} · ${result.score.toLocaleString("en-US")} ${medal(result.score)}`];
    for (const n of result.rounds ?? []) {
      const filled = Math.min(10, Math.floor(n / 500));
      const square = n >= 4000 ? "🟨" : "🟪";
      lines.push(square.repeat(filled) + "⬛".repeat(10 - filled) + (n >= 5000 ? " 🎯" : ""));
      lines.push(`${n.toLocaleString("en-US")} pts`);
    }
    lines.push("──────────", "https://www.geoguessr.com/daily-challenges");
    return lines.join("\n");
  }

  function formatScore(result) {
    return result.score.toLocaleString("en-US");
  }

  const api = { numberFromDate, todaysNumber, findFinishedGames, toResult, shareText, formatScore };
  root.ScrimGeoguessr = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
