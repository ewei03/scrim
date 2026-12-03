// Runs on timeguessr.com. Watches for a finished daily in this tab; once it's
// done, sends the result to the background worker for submission.
(function () {
  ScrimContent.watch({
    game: "timeguessr",
    find: () => ScrimTimeguessr.findFinishedGames(sessionStorage.getItem("tg_final_score")),
    key: (g) => `${g.puzzle}:${g.rounds.join(",")}`,
    toResult: ScrimTimeguessr.toResult,
    shareText: ScrimTimeguessr.shareText,
    label: (r) => `TimeGuessr #${Number(r.puzzle).toLocaleString("en-US")}`,
    score: ScrimTimeguessr.formatScore,
    today: () => String(ScrimTimeguessr.todaysNumber()),
  });
})();
