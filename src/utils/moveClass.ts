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
    "miss",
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
    miss: { name: "Miss", color: "#e8667a", symbol: "✕" },
    blunder: { name: "Blunder", color: "#e53935", symbol: "??" },
};

export function isMoveClass(value: string): value is MoveClass {
    return (MOVE_CLASSES as readonly string[]).includes(value);
}

// Winning chance (0-100) the player can give away and still get each label.
const EXCELLENT_MAX_LOSS = 2;
const GOOD_MAX_LOSS = 5;
// A Miss needs the opponent's previous move to have given away at least this much.
const MISS_MIN_GIFT = 10;
// ...and this move may end at most this much below where things stood before
// that gift; anything worse is a Blunder in its own right.
const MISS_MAX_EXTRA_LOSS = 20;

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
    prevprev = null,
    prev,
    next,
    color,
}: {
    annotation: Annotation;
    isBook: boolean;
    isEngineBest: boolean;
    // Evaluation before the opponent's previous move, used to spot a Miss.
    prevprev?: ScoreValue | null;
    prev: ScoreValue | null;
    next: ScoreValue;
    color: Color;
}): MoveClass {
    if (isBook) return "book";

    // Winning chances (0-100) for the player making this move.
    const winChance = (score: ScoreValue) => getWinChance(normalizeScore(score, color));
    const before = winChance(prev ?? { type: "cp", value: 0 });
    const after = winChance(next);
    const loss = before - after;

    if (prevprev && isMiss(winChance(prevprev), before, after)) return "miss";

    const fromAnnotation = moveClassFromAnnotation(annotation);
    if (fromAnnotation) return fromAnnotation;
    if (isEngineBest) return "best";

    if (loss <= EXCELLENT_MAX_LOSS) return "excellent";
    if (loss <= GOOD_MAX_LOSS) return "good";
    // getAnnotation marks anything above 5% as ?!, so this is only reached on rounding.
    return "inaccuracy";
}

/**
 * A Miss is failing to punish the opponent's mistake: their last move handed
 * over a real chance (at least 10%), and this move gives at least half of it
 * back. If this move ends up more than a blunder's worth (20%) below where
 * things stood before their mistake, it stays a Mistake or Blunder, because
 * the problem is bigger than a missed chance.
 *
 * Arguments are the mover's winning chances (0-100): before the opponent's
 * last move, after it, and after this move.
 */
export function isMiss(beforeTheirMove: number, beforeMyMove: number, afterMyMove: number) {
    const gift = beforeMyMove - beforeTheirMove;
    const loss = beforeMyMove - afterMyMove;
    return (
        gift >= MISS_MIN_GIFT &&
        loss > GOOD_MAX_LOSS &&
        loss >= gift / 2 &&
        afterMyMove >= beforeTheirMove - MISS_MAX_EXTRA_LOSS
    );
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
