import { describe, expect, it } from "vitest";
import { geoguessrNumberFor, parseGeoguessr } from "@/games/geoguessr";
import { parseTimeguessr, timeguessrNumberFor } from "@/games/timeguessr";
import geo from "./geoguessr-core.js";
import tg from "./timeguessr-core.js";

// Save shape from timeguessr.com's code, checked 2026-12-02.
describe("TimeGuessr", () => {
  const ROUNDS = [8123, 9000, 7389, 6000, 8000];
  const finished = (extra: object = {}) =>
    JSON.stringify({
      mode: "daily",
      dailyNumber: "1281",
      score: 38512,
      archive: null,
      roundResults: ROUNDS.map((n) => ({ totalScore: n, yearScoreValue: n / 2, distanceScoreValue: n / 2, guessYear: 2000 })),
      playArray: [{ No: "1281", Year: "2009", Country: "Mexico" }],
      ...extra,
    });

  it("numbers days the same way the app does", () => {
    const now = Date.UTC(2026, 11, 3, 4, 16);
    expect(tg.todaysNumber(now)).toBe(1281);
    expect(tg.todaysNumber(now)).toBe(timeguessrNumberFor(new Date(now)));
  });

  it("finds the finished daily in this tab", () => {
    expect(tg.findFinishedGames(finished())).toEqual([{ puzzle: "1281", rounds: ROUNDS }]);
    expect(tg.toResult({ puzzle: "1281", rounds: ROUNDS })).toEqual({ puzzle: "1281", score: 38512, rounds: ROUNDS });
  });

  it("ignores other modes, archive dailies, unfinished or odd saves", () => {
    expect(tg.findFinishedGames(null)).toEqual([]);
    expect(tg.findFinishedGames("{not json")).toEqual([]);
    expect(tg.findFinishedGames(finished({ mode: "play", dailyNumber: null }))).toEqual([]);
    expect(tg.findFinishedGames(finished({ archive: "1200" }))).toEqual([]);
    expect(tg.findFinishedGames(finished({ score: 1 }))).toEqual([]);
    expect(tg.findFinishedGames(finished({ roundResults: [{ totalScore: 5000 }] }))).toEqual([]);
    expect(tg.findFinishedGames(finished({ roundResults: ROUNDS.map(() => ({ totalScore: 20000 })), score: 100000 }))).toEqual([]);
  });

  it("writes share text the site's parser accepts", () => {
    const result = tg.toResult({ puzzle: "1281", rounds: ROUNDS });
    expect(parseTimeguessr(tg.shareText(result))).toEqual({ ok: true, result });
    expect(tg.formatScore(result)).toBe("38,512");
  });
});

// Reply shapes from geoguessr.com's code, checked 2026-12-02.
describe("GeoGuessr", () => {
  const ROUNDS = [4321, 5000, 2100, 3611, 3500];
  const today = { token: "tok", date: "2026-12-03T04:14:19.5323350Z" };
  const game = {
    state: "finished",
    player: { id: "player-1", guesses: ROUNDS.map((n) => ({ roundScoreInPoints: n, distanceInMeters: 1000 })) },
  };
  const profile = { user: { id: "user-1" } };

  it("numbers days the same way the app does", () => {
    const now = Date.UTC(2026, 11, 3, 12);
    expect(geo.todaysNumber(now)).toBe(geoguessrNumberFor(new Date(now)));
    expect(geo.numberFromDate(today.date)).toBe(geo.todaysNumber(now));
  });

  it("finds today's finished challenge, with each round", () => {
    const found = geo.findFinishedGames({ today, me: { totalScore: 18532 }, game, profile });
    expect(found).toEqual([{ puzzle: "1797", rounds: ROUNDS, account: "user-1" }]);
    expect(geo.toResult(found[0])).toEqual({ puzzle: "1797", score: 18532, rounds: ROUNDS });
  });

  it("takes the total alone when the game can't be read", () => {
    const found = geo.findFinishedGames({ today, me: { totalScore: 18532 }, game: null, profile: null });
    expect(found).toEqual([{ puzzle: "1797", total: 18532, account: null }]);
    expect(geo.toResult(found[0])).toEqual({ puzzle: "1797", score: 18532 });
  });

  it("ignores unplayed, unfinished or odd results", () => {
    expect(geo.findFinishedGames({ today, me: null, game, profile })).toEqual([]);
    expect(geo.findFinishedGames({ today: null, me: { totalScore: 1 }, game, profile })).toEqual([]);
    expect(geo.findFinishedGames({ today, me: { totalScore: 18532 }, game: { ...game, state: "started" }, profile })).toEqual([]);
    expect(geo.findFinishedGames({ today, me: { totalScore: 99 }, game, profile })).toEqual([]);
    const bad = { ...game, player: { ...game.player, guesses: ROUNDS.map(() => ({ roundScoreInPoints: 6000 })) } };
    expect(geo.findFinishedGames({ today, me: { totalScore: 30000 }, game: bad, profile })).toEqual([]);
    expect(geo.findFinishedGames({ today, me: { totalScore: 30000 }, game: null, profile })).toEqual([]);
  });

  it("writes share text the site's parser accepts", () => {
    const now = Date.UTC(2026, 11, 3, 12);
    const withRounds = geo.toResult({ puzzle: "1797", rounds: ROUNDS, account: null });
    expect(parseGeoguessr(geo.shareText(withRounds), now)).toEqual({ ok: true, result: withRounds });
    const totalOnly = { puzzle: "1797", score: 18532 };
    expect(parseGeoguessr(geo.shareText(totalOnly), now)).toMatchObject({ ok: false });
    expect(geo.formatScore(withRounds)).toBe("18,532");
  });
});
