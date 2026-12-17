import { describe, expect, test, vi } from "vitest";

vi.mock("@/bindings", () => ({ commands: {} }));

import { getGameStats, getPGN, innerParsePGN } from "../chess";
import { classifyMove, extractMoveClass, getMoveClass } from "../moveClass";

const even = { type: "cp", value: 0 } as const;

describe("classifyMove", () => {
    const base = {
        annotation: "" as const,
        isBook: false,
        isEngineBest: false,
        prev: even,
        color: "white" as const,
    };

    test("book moves are Book, whatever the engine says", () => {
        expect(classifyMove({ ...base, isBook: true, annotation: "??", next: even })).toBe("book");
    });

    test("existing symbols keep their meaning", () => {
        expect(classifyMove({ ...base, annotation: "!!", next: even })).toBe("brilliant");
        expect(classifyMove({ ...base, annotation: "!", next: even })).toBe("great");
        expect(classifyMove({ ...base, annotation: "?!", next: even })).toBe("inaccuracy");
        expect(classifyMove({ ...base, annotation: "?", next: even })).toBe("mistake");
        expect(classifyMove({ ...base, annotation: "??", next: even })).toBe("blunder");
    });

    test("the engine's top move is Best", () => {
        expect(
            classifyMove({ ...base, isEngineBest: true, next: { type: "cp", value: -10 } }),
        ).toBe("best");
    });

    test("other moves are Excellent or Good by winning chance lost", () => {
        // About 1% winning chance lost.
        expect(classifyMove({ ...base, next: { type: "cp", value: -10 } })).toBe("excellent");
        // About 4% winning chance lost.
        expect(classifyMove({ ...base, next: { type: "cp", value: -45 } })).toBe("good");
    });

    test("losses are measured from the mover's side", () => {
        // Black to move: the evaluation going up is bad for Black.
        expect(classifyMove({ ...base, color: "black", next: { type: "cp", value: 45 } })).toBe(
            "good",
        );
    });
});

describe("getMoveClass", () => {
    test("uses the stored label first", () => {
        expect(getMoveClass({ moveClass: "best", annotations: ["??"] })).toBe("best");
    });

    test("falls back to the symbol for games analysed before labels existed", () => {
        expect(getMoveClass({ annotations: ["N", "?"] })).toBe("mistake");
        expect(getMoveClass({ annotations: ["!?"] })).toBeNull();
        expect(getMoveClass({ annotations: [] })).toBeNull();
    });
});

describe("[%class] in PGN comments", () => {
    test("is read out of the comment and the rest is kept", () => {
        expect(extractMoveClass("[%class best] nice move")).toEqual({
            moveClass: "best",
            rest: "nice move",
        });
        expect(extractMoveClass("[%eval 0.3] [%class book]")).toEqual({
            moveClass: "book",
            rest: "[%eval 0.3] ",
        });
        expect(extractMoveClass("no tag")).toEqual({ moveClass: undefined, rest: "no tag" });
    });

    test("unknown labels are dropped instead of becoming comment text", () => {
        expect(extractMoveClass("[%class amazing]")).toEqual({ moveClass: undefined, rest: "" });
    });

    test("survives saving and loading a game", () => {
        const tree = innerParsePGN([
            { type: "San", value: "e4" },
            { type: "Comment", value: "[%class book]" },
            { type: "San", value: "e5" },
            { type: "Comment", value: "[%class best] a comment" },
            { type: "San", value: "Qh5" },
        ]);
        const e4 = tree.root.children[0];
        const e5 = e4.children[0];
        expect(e4.moveClass).toBe("book");
        expect(e5.moveClass).toBe("best");
        expect(e5.comment).toBe("a comment");
        expect(e5.children[0].moveClass).toBeUndefined();

        const pgn = getPGN(tree.root, {
            headers: null,
            glyphs: true,
            comments: true,
            variations: true,
            extraMarkups: true,
        });
        expect(pgn).toContain("e4 {[%class book] }");
        expect(pgn).toContain("e5 {[%class best] a comment}");

        const stats = getGameStats(tree.root);
        expect(stats.whiteClasses.book).toBe(1);
        expect(stats.blackClasses.best).toBe(1);
    });
});
