import { normalizeShareText } from "./share";
import type { GameAdapter, ParseResult } from "./types";

/**
 * GeoGuessr (geoguessr.com), the Daily Challenge: five locations, each scored
 * out of 5,000. Highest total wins. Free accounts can play it (signed in).
 */
export type GeoguessrResult = {
  puzzle: string;
  /** 0–25,000: the five rounds added up. */
  score: number;
  /** Each round's score, 0–5,000. Absent when the share didn't show them. */
  rounds?: number[];
};

export const ROUNDS = 5;
export const ROUND_MAX = 5_000;
export const MAX_SCORE = ROUNDS * ROUND_MAX;

/**
 * The Daily Challenge has no numbers, only dates, so Scrim numbers its days
 * from 2022-01-01 and shows the date. One challenge worldwide, changing at
 * midnight UTC.
 */
const EPOCH_UTC = Date.UTC(2022, 0, 1);
const DAY_MS = 86_400_000;
export const ZONE = "UTC";

export function geoguessrNumberFor(date: Date): number {
  return Math.floor((date.getTime() - EPOCH_UTC) / DAY_MS);
}

/** GeoGuessr's medal for a total, as its share shows it. */
export function medal(score: number): string {
  return score >= 25_000 ? "🌟" : score >= 22_500 ? "🥇" : score >= 15_000 ? "🥈" : "🥉";
}

const NUMBER = String.raw`\d(?:[\d.,' \t\u00A0\u202F]*\d)?`;
const toNumber = (s: string) => Number(s.replace(/\D/g, ""));

// "GeoGuessr Daily · 12/03/2026 · 18,532 🥈" (or "· 🌟 25,000 🌟"). The date is
// numeric in the player's locale: 12/03/2026, 03/12/2026, 03.12.2026, 2026-12-03…
const HEADER = new RegExp(
  String.raw`GeoGuessr\s+Daily\s*·\s*([0-9./\-\s]+?)\s*·\s*(?:🌟\s*)?(${NUMBER})\s*(?:🌟|🥇|🥈|🥉)?`,
  "iu",
);
// A round: ten squares (🟪 per 500 points, 🟨 instead for 4,000+), 🎯 for 5,000.
const BAR = /^\s*([🟪🟨⬛]{10})\s*(🎯)?\s*$/u;
// Optional round details on the next line: "4,321 pts · 120 km · ⏱️ 0:45".
const STATS = new RegExp(String.raw`^\s*(${NUMBER})\s*\p{L}`, "u");

/** The challenge's day number from the share's date, or null if it can't be read. */
export function numberFromShareDate(date: string, now = Date.now()): number | null {
  const parts = date.trim().split(/[./\-\s]+/).map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) return null;
  const candidates: [number, number, number][] =
    parts[0] > 999
      ? [[parts[0], parts[1], parts[2]]]
      : [
          [parts[2], parts[0], parts[1]], // month first (US)
          [parts[2], parts[1], parts[0]], // day first
        ];
  const days = candidates
    .filter(([y, m, d]) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d)
    .map(([y, m, d]) => Math.round((Date.UTC(y, m - 1, d) - EPOCH_UTC) / DAY_MS));
  if (days.length === 0) return null;
  // Both readings work (e.g. 03/12): the one nearer today is the one just played.
  const today = geoguessrNumberFor(new Date(now));
  return days.reduce((best, n) => (Math.abs(n - today) < Math.abs(best - today) ? n : best));
}

export function checkGeoguessr(rounds: number[]): string | null {
  if (rounds.length !== ROUNDS) return `The Daily Challenge has ${ROUNDS} rounds.`;
  if (rounds.some((n) => !Number.isInteger(n) || n < 0 || n > ROUND_MAX)) {
    return "Each round's score must be between 0 and 5,000.";
  }
  return null;
}

export function parseGeoguessr(text: string, now = Date.now()): ParseResult<GeoguessrResult> {
  const clean = normalizeShareText(text);
  const header = clean.match(HEADER);
  if (!header) return { ok: false, error: "Invalid format for GeoGuessr score. Paste the Daily Challenge's share text." };
  const day = numberFromShareDate(header[1], now);
  if (day === null) return { ok: false, error: "Couldn't read the date in that share." };
  const score = toNumber(header[2]);
  if (score > MAX_SCORE) return { ok: false, error: "The score must be between 0 and 25,000." };

  const lines = clean.slice((header.index ?? 0) + header[0].length).split(/\r?\n/);
  const bars: number[] = [];
  const stats: number[] = [];
  for (let i = 0; i < lines.length && bars.length < ROUNDS; i++) {
    const bar = lines[i].match(BAR);
    if (!bar) continue;
    bars.push(Array.from(bar[1]).filter((c) => c !== "⬛").length);
    const next = lines[i + 1]?.match(STATS);
    if (next) stats.push(toNumber(next[1]));
  }
  if (bars.length !== ROUNDS) return { ok: false, error: "Couldn't find all five rounds. Paste the whole share text." };

  let rounds: number[] | undefined;
  if (stats.length === ROUNDS) {
    const problem = checkGeoguessr(stats);
    if (problem) return { ok: false, error: problem };
    if (stats.reduce((a, b) => a + b, 0) !== score) return { ok: false, error: "The five rounds don't add up to that score." };
    rounds = stats;
  } else {
    // Each square is 500 points, rounded down, so the bars bound the total.
    const floor = bars.reduce((a, b) => a + b, 0) * 500;
    if (score < floor || score >= floor + ROUNDS * 500) {
      return { ok: false, error: "The rounds don't add up to that score." };
    }
  }
  return { ok: true, result: { puzzle: String(day), score, ...(rounds ? { rounds } : {}) } };
}

export function manualGeoguessr(puzzle: string, score: number): GeoguessrResult {
  return { puzzle, score };
}

export const geoguessr: GameAdapter<GeoguessrResult> = {
  id: "geoguessr",
  name: "GeoGuessr",
  url: "https://www.geoguessr.com/daily-challenges",
  source: "geoguessr.com",
  color: "#9b8cf0",
  free: true,

  puzzleForDate: ([y, m, d]) => String(Math.round((Date.UTC(y, m - 1, d) - EPOCH_UTC) / DAY_MS)),
  // "Dec 3": the Daily Challenge goes by date.
  puzzleLabel: (id) =>
    new Date(EPOCH_UTC + Number(id) * DAY_MS).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
  zone: ZONE,
  autoSubmit: true,

  shareHint: "Finish today's Daily Challenge, click Share, copy the text, then paste it here.",
  parseShareText: (text) => parseGeoguessr(text),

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
