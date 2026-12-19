import { makeFen } from "chessops/fen";
import { parseSan } from "chessops/san";
import { positionFromFen } from "./chessops";
import { searchPosition } from "./db";
import { getNodeAtPath, type TreeNode, treeIterator } from "./treeReducer";
import { TreeStoreState } from "@/state/store/tree";
import { memoize } from "proxy-memoize";

export type PositionMove = {
    san: string;
    games: number;
    totalGames: number;
    frequency: number;
    white: number;
    draw: number;
    black: number;
    inRepertoire: boolean;
    coverage: number;
    childIndex: number;
};

/** A position without its move counters, so transpositions compare equal. */
export function positionKey(fen: string): string {
    return fen.split(" ").slice(0, 4).join(" ");
}

/** The first node that continues from each position in the tree. */
function expandedNodes(root: TreeNode): Map<string, { node: TreeNode; path: number[] }> {
    const expanded = new Map<string, { node: TreeNode; path: number[] }>();
    for (const { node, position } of treeIterator(root)) {
        const key = positionKey(node.fen);
        if (node.children.length > 0 && !expanded.has(key)) {
            expanded.set(key, { node, path: position });
        }
    }
    return expanded;
}

export async function computeTreeCoverage(
    root: TreeNode,
    userColor: "white" | "black",
    dbPath: string,
    minGames: number,
    startPath: number[] = [],
    signal?: AbortSignal,
): Promise<{
    coverageMap: Map<string, number>;
    gamesMap: Map<string, number>;
    missingGamesMap: Map<string, number>;
}> {
    const userParity = userColor === "white" ? 0 : 1;
    const coverageMap = new Map<string, number>();
    const gamesMap = new Map<string, number>();
    const missingGamesMap = new Map<string, number>();
    const expanded = expandedNodes(root);
    const answered = new Map<string, { coverage: number; missing: number }>();
    const inProgress = new Set<string>();

    async function getDbMoves(
        fen: string,
    ): Promise<{ moves: { move: string; games: number }[]; total: number }> {
        signal?.throwIfAborted();
        // A failed lookup must reject: treating it as "no games" would report
        // the position as fully covered.
        const [openings] = await searchPosition(
            {
                path: dbPath,
                position: { fen, type_: "exact" },
            },
            "coverage-calc",
        );
        signal?.throwIfAborted();

        const moves = openings
            .filter((op) => op.move !== "*")
            .map((op) => ({
                move: op.move,
                games: op.total,
            }));
        const gamesEndingHere = openings.find((op) => op.move === "*")?.total ?? 0;
        const total = moves.reduce((acc, m) => acc + m.games, gamesEndingHere);

        return { moves, total };
    }

    async function compute(node: TreeNode, path: number[]): Promise<number> {
        signal?.throwIfAborted();
        const key = positionKey(node.fen);

        if (node.children.length === 0) {
            // The same position may be answered elsewhere. One that is still
            // being computed is a repetition, so it counts as unanswered.
            const elsewhere = expanded.get(key);
            if (elsewhere && !inProgress.has(key)) {
                if (!answered.has(key)) await compute(elsewhere.node, elsewhere.path);
                const { coverage, missing } = answered.get(key)!;
                const pathKey = path.join(",");
                coverageMap.set(pathKey, coverage);
                gamesMap.set(pathKey, (await getDbMoves(node.fen)).total);
                missingGamesMap.set(pathKey, missing);
                return coverage;
            }
            return computeNode(node, path);
        }

        const nested = inProgress.has(key);
        inProgress.add(key);
        const coverage = await computeNode(node, path);
        if (!nested) inProgress.delete(key);
        if (!answered.has(key)) {
            answered.set(key, { coverage, missing: missingGamesMap.get(path.join(",")) ?? 0 });
        }
        return coverage;
    }

    /** Coverage of the position after a move, if the tree answers it anywhere. */
    async function computeAfter(fen: string, san: string): Promise<number | null> {
        const [pos] = positionFromFen(fen);
        const move = pos && parseSan(pos, san);
        if (!move) return null;
        pos.play(move);
        const key = positionKey(makeFen(pos.toSetup()));
        const elsewhere = expanded.get(key);
        if (!elsewhere || inProgress.has(key)) return null;
        if (!answered.has(key)) await compute(elsewhere.node, elsewhere.path);
        return answered.get(key)!.coverage;
    }

    async function computeNode(node: TreeNode, path: number[]): Promise<number> {
        const pathKey = path.join(",");

        const { moves: dbMoves, total: totalGames } = await getDbMoves(node.fen);
        gamesMap.set(pathKey, totalGames);

        if (totalGames < minGames) {
            coverageMap.set(pathKey, 1);
            missingGamesMap.set(pathKey, 0);
            return 1;
        }

        const isOpponentTurn = node.halfMoves % 2 !== userParity;

        if (isOpponentTurn) {
            const significantMoves = dbMoves.filter((m) => m.games >= minGames);
            const significantTotal = significantMoves.reduce((acc, m) => acc + m.games, 0);

            if (significantTotal === 0) {
                coverageMap.set(pathKey, 1);
                missingGamesMap.set(pathKey, 0);
                return 1;
            }

            let coverage = 0;
            let maxMissingChildGames = 0;
            for (const dbMove of significantMoves) {
                const childIdx = node.children.findIndex((c) => c.san === dbMove.move);
                if (childIdx !== -1) {
                    const frequency = dbMove.games / significantTotal;
                    const childCoverage = await compute(node.children[childIdx], [
                        ...path,
                        childIdx,
                    ]);
                    coverage += frequency * childCoverage;
                } else {
                    // The reply may lead to a position answered elsewhere.
                    const known = await computeAfter(node.fen, dbMove.move);
                    if (known !== null) {
                        coverage += (dbMove.games / significantTotal) * known;
                    } else if (dbMove.games > maxMissingChildGames) {
                        maxMissingChildGames = dbMove.games;
                    }
                }
            }
            if (node.children.length === 0) {
                coverage = Math.max(coverage, Math.min(minGames / totalGames, 1));
            }
            coverageMap.set(pathKey, coverage);
            missingGamesMap.set(pathKey, maxMissingChildGames);
            return coverage;
        }
        if (node.children.length === 0) {
            coverageMap.set(pathKey, 0);
            missingGamesMap.set(pathKey, totalGames);
            return 0;
        }
        const childCoverage = await compute(node.children[0], [...path, 0]);
        coverageMap.set(pathKey, childCoverage);
        missingGamesMap.set(pathKey, 0);
        return childCoverage;
    }

    const startNode = getNodeAtPath(root, startPath);
    await compute(startNode, startPath);
    return { coverageMap, gamesMap, missingGamesMap };
}

export function findNextGap(
    root: TreeNode,
    startPath: number[],
    userColor: "white" | "black",
    coverageMap: Map<string, number>,
    gamesMap: Map<string, number>,
    missingGamesMap: Map<string, number>,
    minGames: number,
): number[] | null {
    const userParity = userColor === "white" ? 0 : 1;
    const expanded = expandedNodes(root);
    const startNode = getNodeAtPath(root, startPath);

    function findNextInSubtree(node: TreeNode, path: number[]): number[] | null {
        const pathKey = path.join(",");
        const coverage = coverageMap.get(pathKey) ?? 0;
        const games = gamesMap.get(pathKey) ?? 0;

        if (coverage >= 1 || games < minGames) {
            return null;
        }
        if (node.children.length === 0 && expanded.has(positionKey(node.fen))) return null;

        const isUserTurn = node.halfMoves % 2 === userParity;

        for (let i = 0; i < node.children.length; i++) {
            const result = findNextInSubtree(node.children[i], [...path, i]);
            if (result) return result;
        }

        if (path.length > startPath.length) {
            if (isUserTurn && node.children.length === 0) {
                return path;
            }

            // With every reply present, the missing coverage lies deeper or
            // behind a transposition, and is reported there.
            if (!isUserTurn && (missingGamesMap.get(pathKey) ?? 0) > 0) {
                return path;
            }
        }

        return null;
    }

    return findNextInSubtree(startNode, startPath);
}

export function findBiggestGap(
    root: TreeNode,
    userColor: "white" | "black",
    coverageMap: Map<string, number>,
    gamesMap: Map<string, number>,
    missingGamesMap: Map<string, number>,
    minGames: number,
    startPath: number[] = [],
): number[] | null {
    const userParity = userColor === "white" ? 0 : 1;
    const expanded = expandedNodes(root);
    const startNode = getNodeAtPath(root, startPath);

    let maxMissing = -1;
    let bestPath: number[] | null = null;

    function traverse(node: TreeNode, path: number[]): boolean {
        const pathKey = path.join(",");
        const coverage = coverageMap.get(pathKey) ?? 0;
        const games = gamesMap.get(pathKey) ?? 0;
        const missing = missingGamesMap.get(pathKey) ?? 0;

        if (coverage >= 1 || games < minGames) {
            return false;
        }
        if (node.children.length === 0 && expanded.has(positionKey(node.fen))) return false;

        const isUserTurn = node.halfMoves % 2 === userParity;

        let childHasGap = false;
        for (let i = 0; i < node.children.length; i++) {
            const hasGap = traverse(node.children[i], [...path, i]);
            if (hasGap) {
                childHasGap = true;
            }
        }

        if (path.length > startPath.length) {
            let isGap = false;
            if (isUserTurn && node.children.length === 0) {
                isGap = true;
            } else if (!isUserTurn && !childHasGap && missing > 0) {
                isGap = true;
            }

            if (isGap) {
                if (missing > maxMissing) {
                    maxMissing = missing;
                    bestPath = path;
                } else if (missing === maxMissing && bestPath !== null) {
                    if (path.length < bestPath.length) {
                        bestPath = path;
                    }
                }
            }
        }

        return true;
    }

    traverse(startNode, startPath);
    return bestPath;
}

function getTreeStats(root: TreeNode) {
    const iterator = treeIterator(root);
    const tree = Array.from(iterator);
    const total = tree.length - 1;
    const leafs = tree.filter((item) => item.node.children.length === 0).length;
    const depth = tree.reduce((acc, item) => {
        if (item.position.length > acc) {
            return item.position.length;
        }
        return acc;
    }, 0);
    return { total, leafs, depth };
}

export const getStats = memoize((store: TreeStoreState) => getTreeStats(store.root));
