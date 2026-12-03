// Pure TimeGuessr helpers shared by the content script and the tests.
// Loaded as a classic content script, so it exposes a global.
//
// From timeguessr.com's code (checked 2026-12-02): the daily in progress is in
// localStorage "tg_progress_daily". When the fifth round ends, the game
// removes that, saves the finished game in sessionStorage "tg_final_score" as
// { mode: "daily", dailyNumber: "1281", score, archive, roundResults: [5 x
// { totalScore, yearScoreValue, distanceScoreValue, guessYear, actualYear,
// distanceMeters, noGuess? }], playArray, ... } and opens /final-score, which
// sets localStorage "lastCompletedDaily". Each round is out of 10,000. Archive
// dailies (archive set) and other modes are ignored. Only the round scores
// are sent, not the photos, years or places. No accounts are read.
//
// sessionStorage belongs to the tab, so a finished daily is only seen in the
// tab it was played in.
(function (root) {
  const EPOCH_UTC = Date.UTC(2023, 4, 31); // #0
  const DAY_MS = 86400000;
  const ROUNDS = 5;
  const ROUND_MAX = 10000;
  const KEYCAPS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];

  /** Today's daily number: one daily worldwide, changing at midnight in UTC−7. */
  function todaysNumber(now = Date.now()) {
    return Math.floor((now - 7 * 3600000 - EPOCH_UTC) / DAY_MS);
  }

  /** The finished daily in this tab, if any. `raw` is sessionStorage "tg_final_score". */
  function findFinishedGames(raw) {
    let s;
    try {
      s = JSON.parse(raw ?? "null");
    } catch {
      return [];
    }
    if (!s || s.mode !== "daily" || s.archive || !Array.isArray(s.roundResults)) return [];
    const puzzle = Number(s.dailyNumber);
    if (!Number.isInteger(puzzle) || puzzle < 1) return [];
    if (s.roundResults.length !== ROUNDS) return [];
    const rounds = s.roundResults.map((r) => Number(r?.totalScore));
    if (rounds.some((n) => !Number.isInteger(n) || n < 0 || n > ROUND_MAX)) return [];
    if (Number(s.score) !== rounds.reduce((a, b) => a + b, 0)) return [];
    return [{ puzzle: String(puzzle), rounds }];
  }

  function toResult(g) {
    return { puzzle: g.puzzle, score: g.rounds.reduce((a, b) => a + b, 0), rounds: g.rounds };
  }

  /** The parts of TimeGuessr's share that Scrim reads: the number, the total and each round's score. */
  function shareText(result) {
    const rows = result.rounds.map((n, i) => `${KEYCAPS[i]} 🏆${n.toLocaleString("en-US")}`);
    return `TimeGuessr #${result.puzzle} — ${result.score.toLocaleString("en-US")}/50,000\n\n${rows.join("\n")}\n\nhttps://timeguessr.com`;
  }

  function formatScore(result) {
    return result.score.toLocaleString("en-US");
  }

  const api = { todaysNumber, findFinishedGames, toResult, shareText, formatScore };
  root.ScrimTimeguessr = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
