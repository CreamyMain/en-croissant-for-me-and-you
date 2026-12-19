import { expect, test, vi } from "vitest";

vi.mock("@/bindings", () => ({ commands: {} }));

import { makeFen } from "chessops/fen";
import { parseSan } from "chessops/san";
import { positionFromFen } from "@/utils/chessops";
import {
    commonStart,
    expandOpening,
    fixedMoves,
    type Lookup,
    type LookupResult,
    SIZES,
    startsForOpening,
    withBackup,
} from "@/utils/openingLearner";
import { positionKey } from "@/utils/repertoire";
import { createNode, defaultTree, type TreeNode } from "@/utils/treeReducer";

const START = defaultTree().root.fen;

function fenAfter(line: string): string {
    const [pos] = positionFromFen(START);
    for (const san of line.split(" ").filter(Boolean)) pos!.play(parseSan(pos!, san)!);
    return makeFen(pos!.toSetup());
}
const keyAfter = (line: string) => positionKey(fenAfter(line));

type Table = Record<string, Record<string, number>>;

function lookupFrom(table: Table, source: "gm" | "masters" = "gm"): Lookup {
    const byKey = new Map(Object.entries(table).map(([line, m]) => [keyAfter(line), m]));
    return async (fen) => ({
        moves: Object.entries(byKey.get(positionKey(fen)) ?? {}).map(([san, games]) => ({
            san,
            games,
        })),
        source,
    });
}

const caro = (table: Table, extra = {}) =>
    expandOpening({
        starts: [["e4", "c6"]],
        color: "black",
        size: "essentials",
        lookup: lookupFrom(table),
        ...extra,
    });

/** A game with one move available in every position, for `plies` plies. */
const shuffle = ["Nf3", "Nf6", "Nc3", "Nc6", "Rb1", "Rb8", "a3", "a6", "b3", "b6", "g3", "g6"];
const longLine = [
    ...shuffle,
    ..."h3 h6 d3 d6 e3 e6 Bd2 Bd7 Be2 Be7 O-O O-O Ra1 Ra8 Re1 Re8 Bf1 Bf8 d4 d5 a4 a5".split(" "),
    ..."h4 h5 b4 b5 Kg2 Kg7 Kg1 Kg8".split(" "),
];

test("plays the most played move, and breaks a tie alphabetically", async () => {
    const plan = await caro({
        "e4 c6": { d4: 60, Nc3: 40 },
        "e4 c6 d4": { d5: 90, g6: 10 },
        "e4 c6 Nc3": { g6: 50, d5: 50 },
    });
    expect(plan.positions.map((p) => [p.line.join(" "), p.move])).toEqual([
        ["e4 c6 d4", "d5"],
        ["e4 c6 Nc3", "d5"],
    ]);
    expect(plan.lines).toEqual([
        ["e4", "c6", "d4", "d5"],
        ["e4", "c6", "Nc3", "d5"],
    ]);
});

test("follows the move already in the repertoire", async () => {
    const plan = await caro(
        { "e4 c6": { d4: 100 }, "e4 c6 d4": { d5: 99, g6: 1 }, "e4 c6 d4 g6": { Nc3: 30 } },
        { fixed: new Map([[keyAfter("e4 c6 d4"), "g6"]]) },
    );
    expect(plan.positions[0]).toMatchObject({ move: "g6", fromRepertoire: true, closeCall: false });
});

test("follows a choice and still offers the alternatives", async () => {
    const plan = await caro(
        { "e4 c6": { d4: 100 }, "e4 c6 d4": { d5: 60, g6: 50 } },
        { choices: new Map([[keyAfter("e4 c6 d4"), "g6"]]) },
    );
    expect(plan.positions[0]).toMatchObject({
        move: "g6",
        fromRepertoire: false,
        closeCall: true,
        candidates: [
            { san: "d5", games: 60 },
            { san: "g6", games: 50 },
        ],
    });
});

test("skips a rejected move and does not offer it", async () => {
    const plan = await caro(
        { "e4 c6": { d4: 100 }, "e4 c6 d4": { d5: 60, g6: 50, e6: 5 } },
        { rejected: new Map([[keyAfter("e4 c6 d4"), new Set(["d5"])]]) },
    );
    expect(plan.positions[0]).toMatchObject({ move: "g6", closeCall: false });
    expect(plan.positions[0].candidates.map((c) => c.san)).toEqual(["g6", "e6"]);
});

test("keeps replies seen in exactly 1 in 20 games, and drops rarer ones", async () => {
    const answers = { "e4 c6 d4": { d5: 100 }, "e4 c6 Nc3": { d5: 100 }, "e4 c6 c4": { d5: 100 } };
    const plan = await caro({ "e4 c6": { d4: 1851, Nc3: 100, c4: 49 }, ...answers });
    expect(plan.positions.map((p) => p.line.at(-1))).toEqual(["d4", "Nc3"]);
    expect(plan.replyCoverage).toBeCloseTo(1951 / 2000);
    const rarer = await caro({ "e4 c6": { d4: 1901, Nc3: 99 }, ...answers });
    expect(rarer.positions.map((p) => p.line.at(-1))).toEqual(["d4"]);
});

test("stops where fewer than 20 games are known", async () => {
    const at = (games: number) =>
        caro({ "e4 c6": { d4: 100 }, "e4 c6 d4": { d5: games } }).then((p) => p.positions.length);
    expect(await at(19)).toBe(0);
    expect(await at(20)).toBe(1);
});

test("an unanswered reply is neither added nor counted as covered", async () => {
    const plan = await caro({ "e4 c6": { d4: 50, Nc3: 50 }, "e4 c6 d4": { d5: 100 } });
    expect(plan.lines).toEqual([["e4", "c6", "d4", "d5"]]);
    expect(plan.replyCoverage).toBeCloseTo(0.5);
});

test.each(["essentials", "standard", "deep"] as const)(
    "%s stops at its last move number",
    async (size) => {
        const lookup = vi.fn<Lookup>(async (fen) => {
            const ply = (Number(fen.split(" ")[5]) - 1) * 2 + (fen.includes(" b ") ? 1 : 0);
            const san = longLine[ply];
            return { moves: san ? [{ san, games: 100 }] : [], source: "gm" };
        });
        const plan = await expandOpening({ starts: [["Nf3"]], color: "white", size, lookup });
        const last = plan.lines[0].length;
        expect(last).toBe(SIZES[size].lastMove * 2 - 1);
    },
);

test("a gap past the size's last move still gets two more moves", async () => {
    const lookup: Lookup = async (fen) => {
        const ply = (Number(fen.split(" ")[5]) - 1) * 2 + (fen.includes(" b ") ? 1 : 0);
        return { moves: [{ san: longLine[ply], games: 100 }], source: "gm" };
    };
    const start = longLine.slice(0, 20);
    const plan = await expandOpening({
        starts: [start],
        color: "white",
        size: "essentials",
        lookup,
    });
    expect(plan.positions).toHaveLength(3);
});

test("two move orders into one position are learned once", async () => {
    const plan = await caro({
        "e4 c6": { d4: 60, Nc3: 40 },
        "e4 c6 d4": { d5: 100 },
        "e4 c6 d4 d5": { Nc3: 100 },
        "e4 c6 Nc3": { d5: 100 },
        "e4 c6 Nc3 d5": { d4: 100 },
        "e4 c6 d4 d5 Nc3": { dxe4: 100 },
    });
    expect(plan.positions.map((p) => p.move)).toEqual(["d5", "d5", "dxe4"]);
    expect(plan.positions[2].reach).toBeCloseTo(1);
    // The second order is kept up to where it joins the first.
    expect(plan.lines).toContainEqual(["e4", "c6", "Nc3", "d5", "d4"]);
    expect(plan.replyCoverage).toBeCloseTo(1);
});

test("a second move with two thirds of the games is a close call", async () => {
    const call = async (games: number) =>
        (await caro({ "e4 c6": { d4: 100 }, "e4 c6 d4": { d5: 100, g6: games } })).positions[0]
            .closeCall;
    expect(await call(67)).toBe(true);
    expect(await call(66)).toBe(false);
});

test("several starts share reach by popularity and teach the moves between them", async () => {
    const plan = await expandOpening({
        starts: [
            ["d4", "d5", "Bf4"],
            ["d4", "Nf6", "Bf4"],
        ],
        color: "white",
        size: "essentials",
        lookup: lookupFrom({
            "d4 d5 Bf4": { c5: 75 },
            "d4 Nf6 Bf4": { g6: 25 },
            "d4 d5 Bf4 c5": { e3: 50 },
            "d4 Nf6 Bf4 g6": { Nc3: 50 },
        }),
    });
    const found = plan.positions.map((p) => [p.line.join(" "), p.move, p.reach]);
    expect(found).toEqual([
        ["d4 d5", "Bf4", 0.75],
        ["d4 Nf6", "Bf4", 0.25],
        ["d4 d5 Bf4 c5", "e3", 0.75],
        ["d4 Nf6 Bf4 g6", "Nc3", 0.25],
    ]);
});

test("marks a side line that ends as soon as it branches off", async () => {
    const plan = await caro({
        "e4 c6": { d4: 90, Nc3: 10 },
        "e4 c6 d4": { d5: 100 },
        "e4 c6 Nc3": { d5: 100 },
        "e4 c6 d4 d5": { e5: 100 },
        "e4 c6 d4 d5 e5": { Bf5: 100 },
    });
    const stops = plan.positions.filter((p) => p.stopsHere).map((p) => p.line.at(-1));
    expect(stops).toEqual(["Nc3"]);
});

test("a failed lookup rejects", async () => {
    const lookup: Lookup = async () => {
        throw new Error("boom");
    };
    await expect(
        expandOpening({ starts: [["e4"]], color: "white", size: "deep", lookup }),
    ).rejects.toThrow("boom");
});

test("an aborted run rejects", async () => {
    const controller = new AbortController();
    const lookup: Lookup = async () => {
        controller.abort();
        return { moves: [{ san: "e5", games: 100 }], source: "gm" };
    };
    await expect(
        expandOpening({
            starts: [["e4"]],
            color: "white",
            size: "deep",
            lookup,
            signal: controller.signal,
        }),
    ).rejects.toThrow();
});

const result = (games: number, source: "gm" | "masters"): LookupResult => ({
    moves: games ? [{ san: "e4", games }] : [],
    source,
});

test("the backup is asked only below 20 games and used only from 20", async () => {
    const run = async (gm: number, masters: number) => {
        const backup = vi.fn(async () => result(masters, "masters"));
        const lookup = withBackup(async () => result(gm, "gm"), backup, vi.fn());
        return [(await lookup(START)).source, backup.mock.calls.length];
    };
    expect(await run(20, 500)).toEqual(["gm", 0]);
    expect(await run(19, 500)).toEqual(["masters", 1]);
    expect(await run(19, 20)).toEqual(["masters", 1]);
    expect(await run(19, 19)).toEqual(["gm", 1]);
});

test("an unreachable backup is reported once and not asked again", async () => {
    const backup = vi.fn(async () => {
        throw new Error("offline");
    });
    const unavailable = vi.fn();
    const lookup = withBackup(async () => result(5, "gm"), backup, unavailable);
    const found = await Promise.all([lookup(START), lookup(START), lookup(START)]);
    expect(found.map((r) => r.source)).toEqual(["gm", "gm", "gm"]);
    expect(backup).toHaveBeenCalledTimes(1);
    expect(unavailable).toHaveBeenCalledTimes(1);
});

test("a failing main source is not hidden by the backup", async () => {
    const lookup = withBackup(
        async () => {
            throw new Error("boom");
        },
        async () => result(500, "masters"),
        vi.fn(),
    );
    await expect(lookup(START)).rejects.toThrow("boom");
});

test("the London starts from three setups; other openings from one", () => {
    const london = startsForOpening("London System", "1. d4 d5 2. Nf3 Nf6 3. Bf4");
    expect(london.map((s) => s.join(" "))).toEqual([
        "d4 d5 Nf3 Nf6 Bf4",
        "d4 Nf6 Nf3 g6 Bf4",
        "d4 Nf6 Nf3 e6 Bf4",
    ]);
    expect(commonStart(london)).toEqual(["d4"]);
    expect(startsForOpening("Caro-Kann Defense", "1. e4 c6")).toEqual([["e4", "c6"]]);
    expect(commonStart([["e4", "c6"]])).toEqual(["e4", "c6"]);
});

test("reads the repertoire's own first choice in each position", () => {
    const { root } = defaultTree();
    const add = (parent: TreeNode, line: string, san: string) => {
        const [pos] = positionFromFen(parent.fen);
        const child = createNode({
            fen: fenAfter(line),
            move: parseSan(pos!, san)!,
            san,
            halfMoves: parent.halfMoves + 1,
        });
        parent.children.push(child);
        return child;
    };
    const e4 = add(root, "e4", "e4");
    add(e4, "e4 c6", "c6");
    add(e4, "e4 e5", "e5");
    expect(fixedMoves(root, "black")).toEqual(new Map([[keyAfter("e4"), "c6"]]));
    expect(fixedMoves(root, "white")).toEqual(new Map([[keyAfter(""), "e4"]]));
});
