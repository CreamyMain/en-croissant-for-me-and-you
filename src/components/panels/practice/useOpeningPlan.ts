import { useAtomValue } from "jotai";
import { useEffect, useMemo, useRef, useState } from "react";
import { type CheckedPosition, type CheckPosition, commands } from "@/bindings";
import { coverageMinGamesAtom, enginesAtom, sessionsAtom } from "@/state/atoms";
import { searchPosition } from "@/utils/db";
import { getMasterGames } from "@/utils/lichess/api";
import {
    checkOpening,
    type CheckStatus,
    expandOpening,
    fixedMoves,
    type LearnPlan,
    type Lookup,
    type LookupResult,
    type Size,
    type Verdicts,
    withBackup,
} from "@/utils/openingLearner";
import type { TreeNode } from "@/utils/treeReducer";

const LICHESS_TIMEOUT = 10_000;

/** Remembers answers, but not failures, so Retry asks again. */
function cached(lookup: Lookup): Lookup {
    const results = new Map<string, Promise<LookupResult>>();
    return (fen) => {
        let result = results.get(fen);
        if (!result) {
            result = lookup(fen);
            results.set(fen, result);
            result.catch(() => results.delete(fen));
        }
        return result;
    };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Timed out")), ms);
        promise.then(resolve, reject).finally(() => clearTimeout(timer));
    });
}

async function checkWithEngine(
    id: string,
    engine: string,
    positions: CheckPosition[],
    signal: AbortSignal,
): Promise<CheckedPosition[]> {
    signal.throwIfAborted();
    let settled = false;
    // A cancel that arrives before the check has registered itself is lost, so
    // repeat it until the check ends.
    const cancel = async () => {
        while (!settled) {
            await commands.cancelAnalysis(id);
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
        const result = await commands.checkMoves(id, engine, positions);
        if (result.status === "error") throw new Error(result.error);
        return result.data;
    } finally {
        settled = true;
        signal.removeEventListener("abort", cancel);
    }
}

export type OpeningPlan = {
    /** Engine progress is reported under this id. */
    runId: string;
    plan: LearnPlan | null;
    /** Null until the engine check has finished or been given up. */
    status: CheckStatus | null;
    unsound: Set<string>;
    failed: boolean;
    lichessUnavailable: boolean;
};

const EMPTY: OpeningPlan = {
    runId: "",
    plan: null,
    status: null,
    unsound: new Set(),
    failed: false,
    lichessUnavailable: false,
};

/** Plans an opening, and keeps it up to date while its options change. */
export function useOpeningPlan({
    id,
    db,
    root,
    color,
    size,
    starts,
    gapPath,
    choices,
}: {
    id: string;
    db: string;
    root: TreeNode;
    color: "white" | "black";
    size: Size;
    starts: string[][] | null;
    gapPath?: number[];
    choices: Map<string, string>;
}) {
    const engines = useAtomValue(enginesAtom);
    const sessions = useAtomValue(sessionsAtom);
    const minGames = useAtomValue(coverageMinGamesAtom);
    const [state, setState] = useState(EMPTY);
    const [attempt, setAttempt] = useState(0);
    const verdicts = useRef<Verdicts>(new Map());
    const runs = useRef(0);

    const local = (engines ?? []).flatMap((e) => (e.type === "local" ? [e] : []));
    const engine = (local.find((e) => /stockfish/i.test(e.name)) ?? local[0])?.path ?? null;
    const enginesReady = engines !== undefined;
    const token = sessions.find((s) => s.lichess?.accessToken)?.lichess?.accessToken;

    // One source for each preview, so an unreachable Lichess is asked only once.
    const source = useMemo(() => {
        const status = { unavailable: false, closed: false };
        const gm: Lookup = async (fen) => {
            const [openings] = await searchPosition(
                { path: db, position: { fen, type_: "exact" } },
                "opening-learner",
            );
            const moves = openings
                .filter((opening) => opening.move !== "*")
                .map((opening) => ({ san: opening.move, games: opening.total }));
            return { moves, source: "gm" };
        };
        const masters: Lookup = async (fen) => {
            // Failing one request also drops the rest of the queue.
            if (status.closed) throw new Error("The preview was closed");
            const { moves } = await withTimeout(getMasterGames(fen, {}, token), LICHESS_TIMEOUT);
            return {
                moves: moves.map((m) => ({ san: m.san, games: m.white + m.draws + m.black })),
                source: "masters",
            };
        };
        const lookup = withBackup(gm, masters, () => {
            status.unavailable = true;
        });
        return { lookup: cached(lookup), status };
    }, [db, token, starts, size, attempt]);

    useEffect(() => {
        source.status.closed = false;
        return () => {
            source.status.closed = true;
        };
    }, [source]);

    const shownSource = useRef(source);
    useEffect(() => {
        // Only a new choice keeps the old plan on screen while it is replaced.
        const keepPlan = starts !== null && shownSource.current === source;
        shownSource.current = source;
        // Each run has its own id, so cancelling one cannot affect the next.
        const runId = `${id}-${runs.current++}`;
        setState((current) => ({
            ...(keepPlan ? current : EMPTY),
            runId,
            status: null,
            failed: false,
        }));
        if (!starts || !enginesReady) return;

        const controller = new AbortController();
        const { signal } = controller;
        const { lookup, status: lichess } = source;
        checkOpening({
            expand: (rejected) =>
                expandOpening({
                    starts,
                    color,
                    size,
                    lookup,
                    fixed: fixedMoves(root, color),
                    choices,
                    rejected,
                    answeredElsewhere: gapPath && new Set(fixedMoves(root, color, gapPath).keys()),
                    keepGames: gapPath && minGames,
                    signal,
                }),
            check: engine ? (positions) => checkWithEngine(runId, engine, positions, signal) : null,
            onPlan: (plan) =>
                setState((current) => ({
                    ...current,
                    plan,
                    lichessUnavailable: lichess.unavailable,
                })),
            checked: verdicts.current,
            signal,
        })
            .then(({ plan, status, unsound }) => {
                if (signal.aborted) return;
                setState({
                    runId,
                    plan,
                    status,
                    unsound,
                    failed: false,
                    lichessUnavailable: lichess.unavailable,
                });
            })
            .catch((error) => {
                if (signal.aborted) return;
                console.error("Opening lookup failed", error);
                setState({ ...EMPTY, failed: true });
            });
        return () => controller.abort();
    }, [id, root, color, size, starts, gapPath, choices, source, engine, enginesReady, minGames]);

    return { ...state, retry: () => setAttempt((n) => n + 1) };
}
