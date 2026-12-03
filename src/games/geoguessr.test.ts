import { describe, expect, it } from "vitest";
import { geoguessr, geoguessrNumberFor, medal, numberFromShareDate, parseGeoguessr } from "./geoguessr";

// Share text from geoguessr.com's code, checked 2026-12-02.
describe("GeoGuessr", () => {
  const NOW = Date.UTC(2026, 11, 3, 12);
  const DEC_3 = String(geoguessrNumberFor(new Date(NOW)));
  const bar = (n: number) => {
    const filled = Math.min(10, Math.floor(n / 500));
    return (n >= 4000 ? "🟨" : "🟪").repeat(filled) + "⬛".repeat(10 - filled) + (n >= 5000 ? " 🎯" : "");
  };
  const share = (header: string, rounds: number[], details: boolean) =>
    [
      header,
      ...rounds.flatMap((n) => (details ? [bar(n), `${n.toLocaleString("en-US")} pts · 120 km · 🚶 3 steps · ⏱️ 0:45`] : [bar(n)])),
      "──────────",
      "Your turn!",
      "https://www.geoguessr.com/dc/abc123",
    ].join("\n");
  const ROUNDS = [4321, 5000, 2100, 3611, 3500];

  it("numbers days from 2022-01-01, changing at midnight UTC", () => {
    expect(geoguessrNumberFor(new Date("2026-12-03T00:00:00Z"))).toBe(1797);
    expect(geoguessrNumberFor(new Date("2026-12-02T23:59:59Z"))).toBe(1796);
    expect(geoguessr.puzzleForDate([2026, 12, 3])).toBe("1797");
    expect(geoguessr.puzzleLabel("1797")).toBe("Dec 3");
    expect(geoguessr.zone).toBe("UTC");
  });

  it("reads the share's date in any order, picking the reading nearest today", () => {
    expect(numberFromShareDate("12/03/2026", NOW)).toBe(1797);
    expect(numberFromShareDate("03.12.2026", NOW)).toBe(1797);
    expect(numberFromShareDate("2026-12-03", NOW)).toBe(1797);
    expect(numberFromShareDate("13/12/2026", NOW)).toBe(geoguessrNumberFor(new Date("2026-12-13T00:00Z")));
    expect(numberFromShareDate("31/31/2026", NOW)).toBeNull();
  });

  it("reads the share with round details", () => {
    const text = share(`GeoGuessr Daily · 12/03/2026 · 18,532 ${medal(18532)}`, ROUNDS, true);
    expect(parseGeoguessr(text, NOW)).toEqual({ ok: true, result: { puzzle: DEC_3, score: 18532, rounds: ROUNDS } });
  });

  it("reads the share without them, checking the total against the bars", () => {
    const text = share("GeoGuessr Daily · 12/03/2026 · 18,532 🥈", ROUNDS, false);
    expect(parseGeoguessr(text, NOW)).toEqual({ ok: true, result: { puzzle: DEC_3, score: 18532 } });
    const wrong = share("GeoGuessr Daily · 12/03/2026 · 24,000 🥇", ROUNDS, false);
    expect(parseGeoguessr(wrong, NOW)).toMatchObject({ ok: false, error: /add up/ });
  });

  it("reads a perfect score", () => {
    const text = share("GeoGuessr Daily · 12/03/2026 · 🌟 25,000 🌟", [5000, 5000, 5000, 5000, 5000], true);
    expect(parseGeoguessr(text, NOW)).toMatchObject({ ok: true, result: { score: 25000 } });
  });

  it("rejects shares that don't add up or are cut short", () => {
    const text = share("GeoGuessr Daily · 12/03/2026 · 19,000 🥈", ROUNDS, true);
    expect(parseGeoguessr(text, NOW)).toMatchObject({ ok: false, error: /add up/ });
    const short = share("GeoGuessr Daily · 12/03/2026 · 9,321 🥉", [4321, 5000], true);
    expect(parseGeoguessr(short, NOW)).toMatchObject({ ok: false, error: /five/ });
    expect(parseGeoguessr("Wordle 1,234 3/6", NOW)).toMatchObject({ ok: false, error: /Invalid format/ });
  });

  it("ranks the higher score first, and every result can win", () => {
    const a = { puzzle: "1", score: 20000 };
    const b = { puzzle: "1", score: 10000 };
    expect(geoguessr.compare(a, b)).toBeLessThan(0);
    expect(geoguessr.canWin({ puzzle: "1", score: 0 })).toBe(true);
    expect(geoguessr.formatScore(a)).toBe("20,000");
    expect(geoguessr.average([a, b])).toBe("15,000");
  });
});
