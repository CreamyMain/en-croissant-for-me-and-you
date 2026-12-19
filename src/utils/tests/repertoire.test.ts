import { beforeEach, expect, test, vi } from "vitest";

const { searchPosition } = vi.hoisted(() => ({ searchPosition: vi.fn() }));
vi.mock("@/bindings", () => ({ commands: {} }));
vi.mock("../db", () => ({ searchPosition }));

import { makeFen } from "chessops/fen";
import { makeSan, parseSan } from "chessops/san";
import { positionFromFen } from "@/utils/chessops";
import { computeTreeCoverage, findBiggestGap, findNextGap, positionKey } from "@/utils/repertoire";
import { createNode, defaultTree, type TreeNode } from "@/utils/treeReducer";

/** Adds SAN lines to a tree and returns the path of each line's last move. */
function buildTree(lines: string[]): { root: TreeNode; paths: number[][] } {
    const { root } = defaultTree();
    const paths = lines.map((line) => {
        let node = root;
        const path: number[] = [];
        for (const san of line.split(" ")) {
            let index = node.children.findIndex((c) => c.san === san);
            if (index === -1) {
                const [pos] = positionFromFen(node.fen);
                const move = parseSan(pos!, san)!;
                const name = makeSan(pos!, move);
                pos!.play(move);
                index = node.children.length;
                node.children.push(
                    createNode({
                        fen: makeFen(pos!.toSetup()),
                        move,
                        san: name,
                        halfMoves: node.halfMoves + 1,
                    }),
                );
            }
            path.push(index);
            node = node.children[index];
        }
        return path;
    });
    return { root, paths };
}

/** Answers lookups from "line -> {move: games}", and 0 games elsewhere. */
function games(table: Record<string, Record<string, number>>) {
    const byKey = new Map(
        Object.entries(table).map(([line, moves]) => {
            const { root, paths } = buildTree([line].filter(Boolean));
            let node = root;
            for (const i of paths[0] ?? []) node = node.children[i];
            return [positionKey(node.fen), moves];
        }),
    );
    searchPosition.mockImplementation(async ({ position }: { position: { fen: string } }) => [
        Object.entries(byKey.get(positionKey(position.fen)) ?? {}).map(([move, total]) => ({
            move,
            total,
            white: total,
            draw: 0,
            black: 0,
        })),
        [],
    ]);
}

beforeEach(() => {
    searchPosition.mockReset();
});

test("positionKey ignores move counters", () => {
    expect(positionKey("8/8/8/8/8/8/8/K1k5 w - - 3 9")).toBe("8/8/8/8/8/8/8/K1k5 w - -");
});

test("a failed lookup rejects instead of counting as covered", async () => {
    searchPosition.mockRejectedValue(new Error("boom"));
    const { root } = buildTree(["e4 e5 Nf3"]);
    await expect(computeTreeCoverage(root, "white", "db", 50)).rejects.toThrow("boom");
});

// Both orders reach the same position, but the second has different counters
// because its last pawn move came earlier.
const FIRST = "d4 Nf6 Nf3 d5";
const SECOND = "Nf3 d5 d4 Nf6";

const transposed = {
    Nf3: { d5: 100 },
    "Nf3 d5": { d4: 100 },
    "Nf3 d5 d4": { Nf6: 100 },
    [FIRST]: { c4: 100 },
};

test.each([
    ["after", [`${FIRST} c4`, SECOND]],
    ["before", [SECOND, `${FIRST} c4`]],
])("a transposed leaf %s the answered position is covered", async (_, lines) => {
    games(transposed);
    const { root, paths } = buildTree(lines);
    const leaf = paths[lines.indexOf(SECOND)];
    const { coverageMap } = await computeTreeCoverage(root, "white", "db", 20, [leaf[0]]);
    expect(coverageMap.get(leaf.join(","))).toBe(1);
});

test("a transposed leaf is never offered as a gap", async () => {
    games({
        ...transposed,
        [`${FIRST} c4`]: { e6: 100, c6: 100 },
        [`${FIRST} c4 e6`]: { Nc3: 100 },
        [`${FIRST} c4 c6`]: { Nc3: 100 },
    });
    const { root, paths } = buildTree([SECOND, `${FIRST} c4 e6 Nc3`]);
    const start = [paths[0][0]];
    const result = await computeTreeCoverage(root, "white", "db", 20, start);
    expect(result.coverageMap.get(paths[0].join(","))).toBe(0.5);
    const next = findNextGap(
        root,
        start,
        "white",
        result.coverageMap,
        result.gamesMap,
        result.missingGamesMap,
        20,
    );
    const biggest = findBiggestGap(
        root,
        "white",
        result.coverageMap,
        result.gamesMap,
        result.missingGamesMap,
        20,
        start,
    );
    expect(next).not.toEqual(paths[0]);
    expect(biggest).not.toEqual(paths[0]);
});

test("a line that repeats its own position finishes", async () => {
    games({
        "": { Nf3: 100 },
        Nf3: { Nf6: 100 },
        "Nf3 Nf6": { Ng1: 100 },
        "Nf3 Nf6 Ng1": { Ng8: 100 },
    });
    const { root } = buildTree(["Nf3 Nf6 Ng1 Ng8"]);
    const { coverageMap } = await computeTreeCoverage(root, "white", "db", 20);
    expect(coverageMap.get("")).toBe(0);
});

const CARO = {
    "e4 c6": { d4: 80, Nc3: 20 },
    "e4 c6 d4": { d5: 100 },
    "e4 c6 d4 d5": { Nc3: 100 },
    "e4 c6 d4 d5 Nc3": { dxe4: 100 },
    "e4 c6 Nc3": { d5: 100 },
    "e4 c6 Nc3 d5": { d4: 100 },
};

async function gapsOf(lines: string[]) {
    const { root } = buildTree(lines);
    const start = [0, 0];
    const { coverageMap, gamesMap, missingGamesMap } = await computeTreeCoverage(
        root,
        "black",
        "db",
        20,
        start,
    );
    const args = ["black", coverageMap, gamesMap, missingGamesMap, 20] as const;
    return {
        coverage: coverageMap.get("0,0"),
        next: findNextGap(root, start, ...args),
        biggest: findBiggestGap(root, ...args, start),
    };
}

test("a missing reply that transposes into an answered position is covered", async () => {
    games(CARO);
    expect(await gapsOf(["e4 c6 d4 d5 Nc3 dxe4", "e4 c6 Nc3 d5"])).toEqual({
        coverage: 1,
        next: null,
        biggest: null,
    });
});

test("a gap behind a transposition is reported where it can be filled", async () => {
    games({ ...CARO, "e4 c6 d4 d5 Nc3 dxe4": { Nxe4: 100 } });
    const { next, biggest } = await gapsOf(["e4 c6 d4 d5 Nc3 dxe4", "e4 c6 Nc3 d5"]);
    expect(next).toEqual([0, 0, 0, 0, 0, 0]);
    expect(biggest).toEqual([0, 0, 0, 0, 0, 0]);
});
