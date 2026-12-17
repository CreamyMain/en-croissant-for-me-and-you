import { describe, expect, test, vi } from "vitest";

vi.mock("@/bindings", () => ({ commands: {} }));

import { getGameStats, innerParsePGN } from "../chess";
import { estimateRating, MIN_RATED_MOVES, phaseAt } from "../gameRating";

describe("estimateRating", () => {
    const losses = (acpl: number) => Array(MIN_RATED_MOVES).fill(acpl);

    test("less centipawn loss means a higher rating", () => {
        expect(estimateRating(losses(10))).toBe(2900);
        expect(estimateRating(losses(20))).toBe(2250);
        expect(estimateRating(losses(30))).toBe(1800);
        expect(estimateRating(losses(50))).toBe(1200);
        expect(estimateRating(losses(80))).toBe(650);
    });

    test("stays within 100 and 3200", () => {
        expect(estimateRating(losses(0))).toBe(3200);
        expect(estimateRating(losses(1000))).toBe(100);
    });

    test("needs enough moves to say anything", () => {
        expect(estimateRating(Array(MIN_RATED_MOVES - 1).fill(20))).toBeNull();
    });
});

describe("phaseAt", () => {
    const phases = { middlegamePly: 12, endgamePly: 40 };

    test("splits the game where the evaluation chart does", () => {
        expect(phaseAt(1, phases)).toBe("opening");
        expect(phaseAt(11, phases)).toBe("opening");
        expect(phaseAt(12, phases)).toBe("middlegame");
        expect(phaseAt(40, phases)).toBe("endgame");
    });

    test("a game that never left the opening is all opening", () => {
        expect(phaseAt(30, { middlegamePly: null, endgamePly: null })).toBe("opening");
    });
});

describe("getGameStats", () => {
    test("leaves book moves out of the game rating", () => {
        const tokens = [];
        // 10 moves per side: the first 2 per side are book, the rest lose 50 centipawns.
        for (let i = 0; i < 20; i++) {
            tokens.push({ type: "San" as const, value: ["Nf3", "Nf6", "Ng1", "Ng8"][i % 4] });
            const book = i < 4;
            // Scores from White's view: each side's move moves it 50 towards the opponent.
            const evalPawns = book ? 0 : i % 2 === 0 ? -0.5 : 0;
            tokens.push({
                type: "Comment" as const,
                value: `[%eval ${evalPawns}]${book ? " [%class book]" : ""}`,
            });
        }
        const tree = innerParsePGN(tokens);
        tree.root.score = { value: { type: "cp", value: 0 }, wdl: null };

        const stats = getGameStats(tree.root);
        // 8 rated moves per side, each losing 50 centipawns.
        expect(stats.whiteRating).toBe(1200);
        expect(stats.blackRating).toBe(1200);
        // No piece was traded, so it is all opening.
        expect(stats.phaseAccuracy.opening.white).not.toBeNull();
        expect(stats.phaseAccuracy.middlegame.white).toBeNull();
        expect(stats.phaseAccuracy.endgame.black).toBeNull();
    });
});
