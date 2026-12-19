import { type Chess, makeUci } from "chessops";
import { INITIAL_FEN, makeFen } from "chessops/fen";
import { parseSan } from "chessops/san";
import type { CheckedPosition, CheckPosition } from "@/bindings";
import { positionFromFen } from "./chessops";
import { isPrefix } from "./misc";
import { positionKey } from "./repertoire";
import { type TreeNode, treeIterator } from "./treeReducer";

export type Size = "essentials" | "standard" | "deep";

/** How rare a reply may be, and the last move number to learn. */
export const SIZES: Record<Size, { oneIn: number; lastMove: number }> = {
    essentials: { oneIn: 20, lastMove: 8 },
    standard: { oneIn: 50, lastMove: 12 },
    deep: { oneIn: 200, lastMove: 18 },
};

/** Fewer games than this in a position is no longer theory. */
export const MIN_GAMES = 20;
/** A move may be this many centipawns worse than the engine's best. */
const MAX_LOSS = 30;
const MAX_CHECK_ROUNDS = 3;
/** Only the most played moves are worth considering. */
const MAX_CANDIDATES = 3;

export type Source = "gm" | "masters";
export type MoveStat = { san: string; games: number };
export type LookupResult = { moves: MoveStat[]; source: Source };
export type Lookup = (fen: string) => Promise<LookupResult>;

/** A position where the learner moves. `line` is the SAN that reaches it. */
export type MyPosition = {
    key: string;
    fen: string;
    line: string[];
    move: string;
    candidates: MoveStat[];
    reach: number;
    closeCall: boolean;
    fromRepertoire: boolean;
    /** The line ends as soon as it leaves the most popular reply. */
    stopsHere: boolean;
    source: Source;
};

export type LearnPlan = { positions: MyPosition[]; lines: string[][]; replyCoverage: number };

type Reached = { position: Chess; line: string[]; reach: number; sideLine: boolean };
type OpponentNode = { reach: number; replies: { key: string; games: number }[] };

const countGames = (moves: MoveStat[]) => moves.reduce((sum, m) => sum + m.games, 0);

function play(position: Chess, san: string): Chess | null {
    const move = parseSan(position, san);
    if (!move) return null;
    const next = position.clone();
    next.play(move);
    return next;
}

function playLine(line: string[]): Chess {
    let position = positionFromFen(INITIAL_FEN)[0] as Chess;
    for (const san of line) {
        const next = play(position, san);
        if (!next) throw new Error(`Illegal move ${san} in ${line.join(" ")}`);
        position = next;
    }
    return position;
}

function uciOf(fen: string, san: string): string {
    const [position] = positionFromFen(fen);
    return makeUci(parseSan(position!, san)!);
}

const fenOf = (position: Chess) => makeFen(position.toSetup());
const keyOf = (position: Chess) => positionKey(fenOf(position));

/**
 * Expands openings by how often each position will come up: the learner's own
 * moves are certain, and the opponent's are weighted by popularity.
 *
 * `fixed` holds moves already in the repertoire, `choices` the learner's picks
 * between close calls, and `rejected` moves the engine turned down. Lines stop
 * on reaching a position in `answeredElsewhere`. When filling a gap, replies
 * with at least `keepGames` games are what made it one, so all are kept.
 */
export async function expandOpening({
    starts,
    color,
    size,
    lookup,
    fixed = new Map(),
    choices = new Map(),
    rejected = new Map(),
    answeredElsewhere = new Set(),
    keepGames = Infinity,
    signal,
}: {
    starts: string[][];
    color: "white" | "black";
    size: Size;
    lookup: Lookup;
    fixed?: Map<string, string>;
    choices?: Map<string, string>;
    rejected?: Map<string, Set<string>>;
    answeredElsewhere?: Set<string>;
    keepGames?: number;
    signal?: AbortSignal;
}): Promise<LearnPlan> {
    const { oneIn } = SIZES[size];
    const positions = new Map<string, MyPosition>();
    const opponent = new Map<string, OpponentNode>();
    /** Other move orders, kept up to where they join a known position. */
    const joins: { line: string[]; key: string; mine: boolean }[] = [];
    const levels = new Map<number, Map<string, Reached>>();

    function arrive(position: Chess, line: string[], reach: number, sideLine: boolean) {
        const key = keyOf(position);
        const level = levels.get(line.length) ?? new Map<string, Reached>();
        levels.set(line.length, level);
        const known = level.get(key);
        if (known) known.reach += reach;
        if (known || positions.has(key) || opponent.has(key) || answeredElsewhere.has(key)) {
            joins.push({ line, key, mine: position.turn === color });
        } else {
            level.set(key, { position, line, reach, sideLine });
        }
    }

    const opened = await Promise.all(
        starts.map(async (line) => {
            const position = playLine(line);
            const games = starts.length > 1 ? countGames((await lookup(fenOf(position))).moves) : 1;
            return { line, position, games };
        }),
    );
    signal?.throwIfAborted();
    const startKeys = new Set(opened.map(({ position }) => keyOf(position)));
    const allGames = opened.reduce((sum, start) => sum + start.games, 0);
    const shared = commonStart(starts).length;
    for (const { line, position, games } of opened) {
        const reach = allGames > 0 ? games / allGames : 1 / opened.length;
        // Moves that tell the starts apart have to be learned as well.
        for (let ply = shared; ply < line.length; ply++) {
            const before = playLine(line.slice(0, ply));
            const key = keyOf(before);
            if (before.turn !== color || positions.has(key)) continue;
            positions.set(key, {
                key,
                fen: fenOf(before),
                line: line.slice(0, ply),
                move: line[ply],
                candidates: [],
                reach,
                closeCall: false,
                fromRepertoire: fixed.get(key) === line[ply],
                stopsHere: false,
                source: "gm",
            });
        }
        arrive(position, line, reach, false);
    }
    // A gap past the size's last move still deserves a few moves.
    const lastMove = Math.max(
        SIZES[size].lastMove,
        ...opened.map(({ position }) => position.fullmoves + 2),
    );

    while (levels.size > 0) {
        const ply = Math.min(...levels.keys());
        const level = [...levels.get(ply)!];
        levels.delete(ply);
        const found = await Promise.all(
            level.map(([, { position }]) =>
                position.turn === color && position.fullmoves > lastMove
                    ? null
                    : lookup(fenOf(position)),
            ),
        );
        signal?.throwIfAborted();

        level.forEach(([key, { position, line, reach, sideLine }], index) => {
            const result = found[index];
            if (!result) return;
            const total = countGames(result.moves);
            const popular = result.moves
                .filter((m) => m.games > 0)
                .sort((a, b) => b.games - a.games || (a.san < b.san ? -1 : 1));

            if (position.turn === color) {
                const own = fixed.get(key);
                if (!own && total < MIN_GAMES) return;
                const top = popular.slice(0, MAX_CANDIDATES);
                const sound = top.filter((m) => !rejected.get(key)?.has(m.san));
                const candidates = sound.length > 0 ? sound : top;
                const closeCall =
                    !own &&
                    candidates.length > 1 &&
                    candidates[1].games * 3 >= candidates[0].games * 2;
                const choice = choices.get(key);
                const move =
                    own ?? (candidates.some((m) => m.san === choice) ? choice! : candidates[0].san);
                const next = play(position, move);
                if (!next) return;
                positions.set(key, {
                    key,
                    fen: fenOf(position),
                    line,
                    move,
                    candidates,
                    reach,
                    closeCall,
                    fromRepertoire: own !== undefined,
                    stopsHere: sideLine,
                    source: result.source,
                });
                arrive(next, [...line, move], reach, false);
                return;
            }

            if (total < MIN_GAMES) return;
            const replies: OpponentNode["replies"] = [];
            opponent.set(key, { reach, replies });
            popular.forEach((reply, rank) => {
                const next = play(position, reply.san);
                if (!next) return;
                replies.push({ key: keyOf(next), games: reply.games });
                // Multiplied out so that exactly 1 in N is kept.
                const common = reach * reply.games * oneIn >= total - 1e-9;
                if (common || (startKeys.has(key) && reply.games >= keepGames)) {
                    arrive(next, [...line, reply.san], (reach * reply.games) / total, rank > 0);
                }
            });
        });
    }

    const answered = (key: string) =>
        positions.has(key) || fixed.has(key) || answeredElsewhere.has(key);
    const learned = [...positions.values()];
    const lines = [
        ...learned.map((p) => [...p.line, p.move]),
        // An unanswered position is no use to join.
        ...joins.filter((join) => !join.mine || answered(join.key)).map((join) => join.line),
    ];
    // Lines that still have a reply after the learner's move.
    const continued = new Set(
        [...learned, ...joins].map(({ line }) => line.slice(0, -1).join(" ")),
    );
    const extended = new Set<string>();
    for (const line of lines) {
        for (let end = 1; end < line.length; end++) extended.add(line.slice(0, end).join(" "));
    }
    for (const position of learned) {
        position.stopsHere &&= !continued.has([...position.line, position.move].join(" "));
    }

    let known = 0;
    let reached = 0;
    for (const { reach, replies } of opponent.values()) {
        const total = replies.reduce((sum, reply) => sum + reply.games, 0);
        const covered = replies
            .filter((reply) => answered(reply.key))
            .reduce((sum, reply) => sum + reply.games, 0);
        known += (reach * covered) / total;
        reached += reach;
    }

    return {
        positions: learned,
        lines: lines.filter((line) => !extended.has(line.join(" "))),
        replyCoverage: reached > 0 ? known / reached : 0,
    };
}

function worseCandidates(position: MyPosition, check: CheckedPosition): string[] {
    return position.candidates
        .filter((_, index) => check.best - check.scores[index] > MAX_LOSS)
        .map((candidate) => candidate.san);
}

function judge(plan: LearnPlan, checks: CheckedPosition[]) {
    const byKey = new Map(plan.positions.map((p) => [p.key, p]));
    return checks.flatMap((check) => {
        const position = byKey.get(positionKey(check.fen));
        if (!position || position.fromRepertoire || position.candidates.length === 0) return [];
        const worse = worseCandidates(position, check);
        const unsound = worse.length === position.candidates.length;
        return [{ key: position.key, rejected: new Set(unsound ? [] : worse), unsound }];
    });
}

/** Candidates the engine turns down. `checks` score the plan's candidates, in order. */
export function rejectedMoves(
    plan: LearnPlan,
    checks: CheckedPosition[],
): Map<string, Set<string>> {
    return new Map(
        judge(plan, checks)
            .filter((verdict) => verdict.rejected.size > 0)
            .map((verdict) => [verdict.key, verdict.rejected]),
    );
}

/** Positions where the engine dislikes every candidate, so the most played is kept. */
export function unsoundPositions(plan: LearnPlan, checks: CheckedPosition[]): Set<string> {
    return new Set(
        judge(plan, checks)
            .filter((verdict) => verdict.unsound)
            .map((verdict) => verdict.key),
    );
}

export type Verdicts = Map<string, { rejected: Set<string>; unsound: boolean }>;
export type CheckStatus = "checked" | "partly" | "unchecked";

/**
 * Expands an opening and replaces moves the engine turns down, until every move
 * has been checked. `onPlan` gets each plan before its check finishes. Verdicts
 * are kept in `checked`, so a later run only checks what is new.
 */
export async function checkOpening({
    expand,
    check,
    onPlan,
    checked = new Map(),
    signal,
}: {
    expand: (rejected: Map<string, Set<string>>) => Promise<LearnPlan>;
    check: ((positions: CheckPosition[]) => Promise<CheckedPosition[]>) | null;
    onPlan: (plan: LearnPlan) => void;
    checked?: Verdicts;
    signal?: AbortSignal;
}): Promise<{ plan: LearnPlan; status: CheckStatus; unsound: Set<string> }> {
    for (let round = 0; ; round++) {
        const plan = await expand(
            new Map([...checked].map(([key, { rejected }]) => [key, rejected])),
        );
        signal?.throwIfAborted();
        onPlan(plan);

        const result = (status: CheckStatus) => ({
            plan,
            status,
            unsound: new Set([...checked].filter(([, v]) => v.unsound).map(([key]) => key)),
        });
        const unchecked = plan.positions.filter(
            (p) => !p.fromRepertoire && p.candidates.length > 0 && !checked.has(p.key),
        );
        if (unchecked.length === 0) return result("checked");
        const incomplete = checked.size > 0 ? "partly" : "unchecked";
        if (!check || round === MAX_CHECK_ROUNDS) return result(incomplete);

        let checks: CheckedPosition[];
        try {
            checks = await check(
                unchecked.map(({ fen, candidates }) => ({
                    fen,
                    moves: candidates.map(({ san }) => uciOf(fen, san)),
                })),
            );
        } catch (error) {
            signal?.throwIfAborted();
            console.error("Engine check failed", error);
            return result(incomplete);
        }
        signal?.throwIfAborted();
        for (const { key, rejected, unsound } of judge(plan, checks)) {
            checked.set(key, { rejected, unsound });
        }
    }
}

/**
 * Asks `backup` about positions the primary source barely knows. Requests go
 * one at a time, and stop for good once the backup cannot be reached.
 */
export function withBackup(primary: Lookup, backup: Lookup, onUnavailable: () => void): Lookup {
    let available = true;
    let queue: Promise<unknown> = Promise.resolve();

    async function ask(fen: string): Promise<LookupResult | null> {
        if (!available) return null;
        try {
            return await backup(fen);
        } catch {
            available = false;
            onUnavailable();
            return null;
        }
    }

    return async (fen) => {
        const result = await primary(fen);
        if (countGames(result.moves) >= MIN_GAMES || !available) return result;
        const turn = queue.then(() => ask(fen));
        queue = turn;
        const other = await turn;
        return other && countGames(other.moves) >= MIN_GAMES ? other : result;
    };
}

/** The London is a setup, so it starts from each of Black's main replies. */
const LONDON = ["d4 d5 Nf3 Nf6 Bf4", "d4 Nf6 Nf3 g6 Bf4", "d4 Nf6 Nf3 e6 Bf4"];

export function startsForOpening(name: string, pgn: string): string[][] {
    if (name === "London System") return LONDON.map((line) => line.split(" "));
    return [pgn.split(/\s+/).filter((token) => token && !/^\d+\./.test(token))];
}

/** Whether any line has a move the tree lacks. */
export function hasNewMoves(root: TreeNode, lines: string[][]): boolean {
    return lines.some((line) => {
        let node: TreeNode | undefined = root;
        return !line.every((san) => (node = node?.children.find((c) => c.san === san)));
    });
}

/** The position after each move of a line. */
export function lineFens(line: string[]): string[] {
    return line.map((_, ply) => fenOf(playLine(line.slice(0, ply + 1))));
}

export function commonStart(starts: string[][]): string[] {
    const [first = [], ...rest] = starts;
    const end = first.findIndex((san, ply) => rest.some((line) => line[ply] !== san));
    return end === -1 ? first : first.slice(0, end);
}

/**
 * The move the repertoire already teaches in each of the learner's positions,
 * leaving out the part of the tree below `except`.
 */
export function fixedMoves(
    root: TreeNode,
    color: "white" | "black",
    except?: number[],
): Map<string, string> {
    const moves = new Map<string, string>();
    const turn = color === "white" ? "w" : "b";
    for (const { node, position } of treeIterator(root)) {
        if (except && isPrefix(except, position)) continue;
        const key = positionKey(node.fen);
        const san = node.children[0]?.san;
        if (san && node.fen.split(" ")[1] === turn && !moves.has(key)) moves.set(key, san);
    }
    return moves;
}
