import type { Color } from "chessops";
import type { Annotation } from "./annotation";
import { getWinChance, normalizeScore } from "./score";
import type { ScoreValue } from "@/bindings";

// Game-review labels for moves, in the order they are listed in the report.
// They are stored in a PGN comment as [%class <name>], next to [%eval] and [%clk].
export const MOVE_CLASSES = [
    "brilliant",
    "great",
    "best",
    "excellent",
    "good",
    "book",
    "inaccuracy",
    "mistake",
    "blunder",
] as const;

export type MoveClass = (typeof MOVE_CLASSES)[number];

type MoveClassInfo = {
    // English name (the translated one comes from useMoveClassLabel).
    name: string;
    // Placeholder icon: a coloured circle with a short symbol in it.
    color: string;
    symbol: string;
};

export const MOVE_CLASS_INFO: Record<MoveClass, MoveClassInfo> = {
    brilliant: { name: "Brilliant", color: "#26a69a", symbol: "!!" },
    great: { name: "Great", color: "#4a8fd1", symbol: "!" },
    best: { name: "Best", color: "#7cb342", symbol: "★" },
    excellent: { name: "Excellent", color: "#9ccc65", symbol: "✓✓" },
    good: { name: "Good", color: "#8d9e7a", symbol: "✓" },
    book: { name: "Book", color: "#a1887f", symbol: "B" },
    inaccuracy: { name: "Inaccuracy", color: "#e8b923", symbol: "?!" },
    mistake: { name: "Mistake", color: "#f08c3c", symbol: "?" },
    blunder: { name: "Blunder", color: "#e53935", symbol: "??" },
};

export function isMoveClass(value: string): value is MoveClass {
    return (MOVE_CLASSES as readonly string[]).includes(value);
}

// Winning chance (0-100) the player can give away and still get each label.
const EXCELLENT_MAX_LOSS = 2;
const GOOD_MAX_LOSS = 5;

/**
 * Labels one move of an analysed game.
 *
 * `annotation` is what getAnnotation already decided (?? ? ?! !! !): those keep
 * their meaning, so the labels always agree with the symbols in the move list.
 * Every other move gets Best, Excellent or Good from the winning chance it gave
 * away, with Best reserved for the engine's top move.
 */
export function classifyMove({
    annotation,
    isBook,
    isEngineBest,
    prev,
    next,
    color,
}: {
    annotation: Annotation;
    isBook: boolean;
    isEngineBest: boolean;
    prev: ScoreValue | null;
    next: ScoreValue;
    color: Color;
}): MoveClass {
    if (isBook) return "book";
    const fromAnnotation = moveClassFromAnnotation(annotation);
    if (fromAnnotation) return fromAnnotation;
    if (isEngineBest) return "best";

    const loss =
        getWinChance(normalizeScore(prev ?? { type: "cp", value: 0 }, color)) -
        getWinChance(normalizeScore(next, color));
    if (loss <= EXCELLENT_MAX_LOSS) return "excellent";
    if (loss <= GOOD_MAX_LOSS) return "good";
    // getAnnotation marks anything above 5% as ?!, so this is only reached on rounding.
    return "inaccuracy";
}

export function moveClassFromAnnotation(annotation: Annotation): MoveClass | null {
    switch (annotation) {
        case "!!":
            return "brilliant";
        case "!":
            return "great";
        case "?!":
            return "inaccuracy";
        case "?":
            return "mistake";
        case "??":
            return "blunder";
        default:
            return null;
    }
}

// The label of a move: the stored one, or for games analysed before labels
// existed, the one implied by its symbol.
export function getMoveClass(node: {
    moveClass?: MoveClass;
    annotations: Annotation[];
}): MoveClass | null {
    if (node.moveClass) return node.moveClass;
    for (const annotation of node.annotations) {
        const moveClass = moveClassFromAnnotation(annotation);
        if (moveClass) return moveClass;
    }
    return null;
}

const CLASS_TAG = /\[%class\s+([a-z]+)\]\s?/;

// Takes [%class name] out of a raw PGN comment.
export function extractMoveClass(comment: string): {
    moveClass: MoveClass | undefined;
    rest: string;
} {
    const match = comment.match(CLASS_TAG);
    if (!match) return { moveClass: undefined, rest: comment };
    return {
        moveClass: isMoveClass(match[1]) ? match[1] : undefined,
        rest: comment.replace(CLASS_TAG, ""),
    };
}
