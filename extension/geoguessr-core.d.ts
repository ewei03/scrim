// Types for geoguessr-core.js (plain JS so Chrome can load it without a build step).
import type { GeoguessrResult } from "../src/games/geoguessr";

export type FinishedGame = { puzzle: string; rounds?: number[]; total?: number; account: string | null };

/** The parts of geoguessr.com's replies that are read (see geoguessr-core.js). */
export type SiteReplies = {
  today: { token?: string; date?: string } | null;
  me: { totalScore?: number } | null;
  game: {
    state?: string;
    player?: { id?: string; guesses?: { roundScoreInPoints?: number }[] };
  } | null;
  profile: { user?: { id?: string } } | null;
};

declare const core: {
  numberFromDate(date: string): number;
  todaysNumber(now?: number): number;
  findFinishedGames(replies: SiteReplies): FinishedGame[];
  toResult(game: FinishedGame): GeoguessrResult;
  shareText(result: GeoguessrResult): string;
  formatScore(result: GeoguessrResult): string;
};
export default core;
