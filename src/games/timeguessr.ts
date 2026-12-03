import { normalizeShareText } from "./share";
import type { GameAdapter, ParseResult } from "./types";

/**
 * TimeGuessr (timeguessr.com), the daily: five photos, each scored out of
 * 10,000 for how close the guessed year and place were. Highest total wins.
 */
export type TimeguessrResult = {
  puzzle: string;
  /** 0–50,000: the five rounds added up. */
  score: number;
  /** Each round's score, 0–10,000. */
  rounds?: number[];
};

export const ROUNDS = 5;
export const ROUND_MAX = 10_000;
export const MAX_SCORE = ROUNDS * ROUND_MAX;

/**
 * TimeGuessr's own daily numbers: #1281 was 2026-12-02, so #0 was 2023-05-31.
 * One puzzle worldwide. Its day ended at 07:00 UTC when checked in December
 * 2026, so Scrim takes it as midnight in UTC−7, all year round.
 */
const EPOCH_UTC = Date.UTC(2023, 4, 31);
const DAY_MS = 86_400_000;
export const ZONE = "Etc/GMT+7";

export function timeguessrNumberFor(date: Date): number {
  return Math.floor((date.getTime() - 7 * 3_600_000 - EPOCH_UTC) / DAY_MS);
}

/** Digits with any grouping the share's locale used: "38,512", "38.512", "38 512". */
const NUMBER = String.raw`\d(?:[\d.,' \t\u00A0\u202F]*\d)?`;
const toNumber = (s: string) => Number(s.replace(/\D/g, ""));

// "TimeGuessr #1281 — 38,512/50,000"
const HEADER = new RegExp(String.raw`TimeGuessr\s*#\s*(${NUMBER})\s*[-–—]\s*(${NUMBER})\s*\/\s*50[.,\s  ]?000`, "iu");
// "1️⃣ 🏆8,123 · 📅 3y · 🌍 120 km" (variation selectors are dropped before this runs).
const ROUND = new RegExp(String.raw`([1-5])⃣\s*🏆\s*(${NUMBER})`, "gu");

export function checkTimeguessr(rounds: number[]): string | null {
  if (rounds.length !== ROUNDS) return `TimeGuessr has ${ROUNDS} rounds.`;
  if (rounds.some((n) => !Number.isInteger(n) || n < 0 || n > ROUND_MAX)) {
    return "Each round's score must be between 0 and 10,000.";
  }
  return null;
}

export function parseTimeguessr(text: string): ParseResult<TimeguessrResult> {
  const clean = normalizeShareText(text);
  const header = clean.match(HEADER);
  if (!header) {
    if (/TimeGuessr\s*[-–—]/iu.test(clean)) return { ok: false, error: "Only the daily counts. Paste the daily's share." };
    return { ok: false, error: "Invalid format for TimeGuessr score." };
  }
  const puzzle = String(toNumber(header[1]));
  const score = toNumber(header[2]);
  const rest = clean.slice((header.index ?? 0) + header[0].length);

  const rounds: number[] = [];
  for (const m of rest.matchAll(ROUND)) {
    if (Number(m[1]) !== rounds.length + 1) break;
    rounds.push(toNumber(m[2]));
  }
  if (rounds.length !== ROUNDS) return { ok: false, error: "Couldn't find all five rounds. Paste the whole share text." };
  const problem = checkTimeguessr(rounds);
  if (problem) return { ok: false, error: problem };
  if (rounds.reduce((a, b) => a + b, 0) !== score) return { ok: false, error: "The five rounds don't add up to that score." };
  return { ok: true, result: { puzzle, score, rounds } };
}

export function manualTimeguessr(puzzle: string, score: number): TimeguessrResult {
  return { puzzle, score };
}

export const timeguessr: GameAdapter<TimeguessrResult> = {
  id: "timeguessr",
  name: "TimeGuessr",
  url: "https://timeguessr.com/play?mode=daily",
  source: "timeguessr.com",
  color: "#e2b86b",
  free: true,

  puzzleForDate: ([y, m, d]) => String(Math.round((Date.UTC(y, m - 1, d) - EPOCH_UTC) / DAY_MS)),
  puzzleLabel: (id) => `#${Number(id).toLocaleString("en-US")}`,
  zone: ZONE,
  autoSubmit: true,

  shareHint: "Finish today's daily, click Share, copy the text, then paste it here.",
  parseShareText: parseTimeguessr,

  compare: (a, b) => b.score - a.score,
  canWin: () => true,
  formatScore: (r) => r.score.toLocaleString("en-US"),
  averageLabel: "Avg score",
  averageHigherIsBetter: true,
  average(results) {
    if (results.length === 0) return null;
    return Math.round(results.reduce((sum, r) => sum + r.score, 0) / results.length).toLocaleString("en-US");
  },
};
