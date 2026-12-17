import { harmonicMean, mean } from "./misc";

// Estimated playing strength for one game, like Chess.com's "Game Rating".
//
// The estimate comes from average centipawn loss (ACPL) on moves outside the
// opening book: rating = INTERCEPT + SLOPE * ln(ACPL + 5).
//
// Calibrated in December 2026 on 386 games (772 player-games): 296 from
// Lumbra's GigaBase, rated 600-2800, and 90 Chess.com rapid games, rated
// 300-900, analysed with Stockfish 18 at depth 14. The fit matches the median
// ACPL of each 200-point rating band, so a player's average game rating lands
// near their real rating. A single game is noisy: about half of all games come
// out within 400 points of the player's rating.
//
//   ACPL 10 -> ~2900, 20 -> ~2250, 30 -> ~1800, 50 -> ~1200, 80 -> ~650
const RATING_INTERCEPT = 6458;
const RATING_SLOPE = -1312;
const ACPL_OFFSET = 5;
const RATING_MIN = 100;
const RATING_MAX = 3200;
// With fewer moves than this outside the opening book, one move decides
// everything, so no rating is shown.
export const MIN_RATED_MOVES = 8;

export function estimateRating(cplosses: number[]): number | null {
    if (cplosses.length < MIN_RATED_MOVES) return null;
    const rating = RATING_INTERCEPT + RATING_SLOPE * Math.log(mean(cplosses) + ACPL_OFFSET);
    const clamped = Math.min(RATING_MAX, Math.max(RATING_MIN, rating));
    return Math.round(clamped / 50) * 50;
}

export const GAME_PHASES = ["opening", "middlegame", "endgame"] as const;
export type GamePhase = (typeof GAME_PHASES)[number];

// Which phase the position after the move at mainline index `ply` is in,
// using the same split as the evaluation chart (src/utils/phase.ts).
export function phaseAt(
    ply: number,
    phases: { middlegamePly: number | null; endgamePly: number | null },
): GamePhase {
    if (phases.endgamePly !== null && ply >= phases.endgamePly) return "endgame";
    if (phases.middlegamePly !== null && ply >= phases.middlegamePly) return "middlegame";
    return "opening";
}

// Accuracy for one phase, or null when the player made no moves in it.
export function phaseAccuracy(accuracies: number[]): number | null {
    return accuracies.length > 0 ? harmonicMean(accuracies) : null;
}
