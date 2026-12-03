// Types for timeguessr-core.js (plain JS so Chrome can load it without a build step).
import type { TimeguessrResult } from "../src/games/timeguessr";

export type FinishedGame = { puzzle: string; rounds: number[] };

declare const core: {
  todaysNumber(now?: number): number;
  findFinishedGames(raw: string | null): FinishedGame[];
  toResult(game: FinishedGame): Required<TimeguessrResult>;
  shareText(result: Required<TimeguessrResult>): string;
  formatScore(result: TimeguessrResult): string;
};
export default core;
