import { describe, expect, it } from "vitest";
import { parseTimeguessr, timeguessr, timeguessrNumberFor } from "./timeguessr";

// Share text from timeguessr.com's code, checked 2026-12-02.
describe("TimeGuessr", () => {
  const share = (header: string, rounds: string[]) =>
    `${header}\n\n${rounds.map((r, i) => `${i + 1}️⃣ 🏆${r} · 📅 3y · 🌍 120 km`).join("\n")}\n\nhttps://timeguessr.com`;

  it("numbers days like TimeGuessr, changing at 07:00 UTC", () => {
    expect(timeguessrNumberFor(new Date("2026-12-03T04:16:00Z"))).toBe(1281);
    expect(timeguessrNumberFor(new Date("2026-12-03T06:59:59Z"))).toBe(1281);
    expect(timeguessrNumberFor(new Date("2026-12-03T07:00:00Z"))).toBe(1282);
    expect(timeguessr.puzzleForDate([2026, 12, 2])).toBe("1281");
    expect(timeguessr.zone).toBe("Etc/GMT+7");
  });

  it("reads the share", () => {
    const text = share("TimeGuessr #1281 — 38,512/50,000", ["8,123", "9,000", "7,389", "6,000", "8,000"]);
    expect(parseTimeguessr(text)).toEqual({
      ok: true,
      result: { puzzle: "1281", score: 38512, rounds: [8123, 9000, 7389, 6000, 8000] },
    });
  });

  it("reads other locales' number grouping and Windows line breaks", () => {
    const text = share("TimeGuessr #1281 — 38.512/50.000", ["8.123", "9.000", "7.389", "6.000", "8.000"]).replace(/\n/g, "\r\n");
    expect(parseTimeguessr(text)).toMatchObject({ ok: true, result: { score: 38512 } });
  });

  it("rejects shares that don't add up, are cut short or aren't the daily", () => {
    expect(parseTimeguessr(share("TimeGuessr #1281 — 40,000/50,000", ["8,123", "9,000", "7,389", "6,000", "8,000"]))).toMatchObject({
      ok: false,
      error: /add up/,
    });
    expect(parseTimeguessr(share("TimeGuessr #1281 — 17,123/50,000", ["8,123", "9,000"]))).toMatchObject({ ok: false, error: /five/ });
    expect(parseTimeguessr(share("TimeGuessr #1281 — 48,000/50,000", ["18,000", "9,000", "7,000", "6,000", "8,000"]))).toMatchObject({
      ok: false,
    });
    expect(parseTimeguessr(share("TimeGuessr — 38,512/50,000", ["8,123", "9,000", "7,389", "6,000", "8,000"]))).toMatchObject({
      ok: false,
      error: /daily/,
    });
    expect(parseTimeguessr("Wordle 1,234 3/6")).toMatchObject({ ok: false, error: /Invalid format/ });
  });

  it("ranks the higher score first, and every result can win", () => {
    const a = { puzzle: "1", score: 40000 };
    const b = { puzzle: "1", score: 30000 };
    expect(timeguessr.compare(a, b)).toBeLessThan(0);
    expect(timeguessr.canWin({ puzzle: "1", score: 0 })).toBe(true);
    expect(timeguessr.formatScore(a)).toBe("40,000");
    expect(timeguessr.average([a, b])).toBe("35,000");
  });
});
