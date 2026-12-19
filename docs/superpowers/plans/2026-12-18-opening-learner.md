# Opening Learner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and fill opening repertoires from strong-GM games inside the Build tab.

**Architecture:** Rust builds the GM file, finds famous-player games and runs engine checks. A pure TypeScript generator takes a lookup function and returns a plan of moves. The Build tab previews that plan and adds it to the tree in one store action.

**Tech Stack:** Tauri, Rust, DuckDB, React, Mantine, Jotai, Zustand, chessops, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-opening-learner-design.md`

## Global Constraints

- The source database is never written to.
- Moves already in a repertoire are never removed, replaced or reordered.
- GM filter: both ratings >= 2400, date >= 2015-01-01, `fen IS NULL`, `ply_count >= 10`.
- Sizes: Essentials 1/20, move 8; Standard 1/50, move 12; Deep 1/200, move 18. Minimum 20 games.
- Engine limit: 30 centipawns. Close call: second move has >= 2/3 of the top move's games.
- No new dependencies. UI text goes through `t()`, with English in `src/translation/en-US.json`.
- Do not commit `src/routeTree.gen.ts`.
- After changing a Rust command, run `pnpm dev` once to regenerate `src/bindings/generated.ts`, and commit it.

## Review Focus

- A database lookup fails halfway through: the user sees an error and Retry, not a short "complete" repertoire. (Tasks 1, 4)
- The repertoire already has a different move at a position: the new lines follow that move. (Task 4)
- The same position is reached by two move orders: one card to learn, no false gap. (Tasks 1, 4)
- The user closes the preview or edits the board during engine checks: checks stop and nothing is added. (Task 7)
- Building the GM file fails, finds no games, or the file exists: no partial file is left and an existing one is untouched. (Task 2)

## Files

| File | Responsibility |
|---|---|
| `src/utils/repertoire.ts` | Coverage fixes, `positionKey` |
| `src-tauri/src/db/gm.rs` (new) | GM file, famous-player lookup |
| `src-tauri/src/db/collection.rs` | Shared "create database from ids" helper |
| `src-tauri/src/engine/check.rs` (new) | Batch engine check |
| `src/utils/openingLearner.ts` (new) | Generator, starting points, sizes |
| `src/state/store/tree.ts` | `addLines` action |
| `src/components/panels/practice/OpeningLearner.tsx` (new) | Form and preview |
| `src/components/panels/practice/GmDatabaseSetup.tsx` (new) | Build GM database card |
| `src/components/panels/practice/RepertoireInfo.tsx` | Wiring, Fill this gap, error state |

---

### Task 1: Make coverage trustworthy

**Files:** Modify `src/utils/repertoire.ts`, `src/components/panels/practice/RepertoireInfo.tsx`, `src/translation/en-US.json`. Test `src/utils/tests/repertoire.test.ts`.

**Interfaces:** Produces `positionKey(fen: string): string`, the first four FEN fields.

- [ ] **Step 1: Write failing tests**, mocking `searchPosition` from `@/utils/db` with `vi.mock`:

```ts
test("positionKey ignores move counters", () => {
    expect(positionKey("8/8/8/8/8/8/8/K1k5 w - - 3 9")).toBe("8/8/8/8/8/8/8/K1k5 w - -");
});
test("a failed lookup rejects", async () => {
    searchPosition.mockRejectedValue(new Error("boom"));
    await expect(computeTreeCoverage(root, "white", "db", 50)).rejects.toThrow("boom");
});
test("a transposed leaf with other counters is covered", async () => {
    // leaf B has the same position as expanded node A, with different counters
    expect((await computeTreeCoverage(tree, "white", "db", 20)).coverageMap.get(leafPath)).toBe(1);
});
```

- [ ] **Step 2:** Run `pnpm vitest run src/utils/tests/repertoire.test.ts`. Expected: FAIL.
- [ ] **Step 3:** In `computeTreeCoverage`, remove the `catch` that returns zero games, and key `fenCoverageCache` and `fenMissingCache` by `positionKey`.
- [ ] **Step 4:** In `RepertoireInfo`, keep an error state for both lookups. Show a red `Alert` reading "Couldn't read the database, so coverage is unknown." with a **Retry** button that reruns them. Hide gap buttons and "No gaps found" while the error is set.
- [ ] **Step 5:** Run the test again, then `pnpm lint`. Expected: PASS. Commit "Stop failed lookups and transpositions from skewing coverage".

### Task 2: Build the GM database

**Files:** Create `src-tauri/src/db/gm.rs`. Modify `src-tauri/src/db/collection.rs`, `db/mod.rs`, `main.rs`, `src/bindings/generated.ts`. Tests inside `gm.rs`.

**Interfaces:** Produces the command `build_gm_database(source: PathBuf, destination: PathBuf) -> Result<usize, Error>`, and in `collection.rs` `pub(super) fn create_from_ids(source: &Connection, destination: &Path, ids: &[i32]) -> Result<usize, Error>`, extracted from the create branch of `copy_collection`.

- [ ] **Step 1: Write failing tests** for `gm_ids(db: &Connection) -> Result<Vec<i32>, Error>` on an in-memory database. Keep one 2400/2400 classical game from 2015-01-01 with Site "Lichess". Reject, one row each: rating 2399, a missing rating, 2014-12-31, a custom FEN, 9 plies, "World Blitz 2019", "World Rapid 2019", "Titled Tuesday", Site "ICCF", time control "180+2", and an exact duplicate.

```rust
assert_eq!(gm_ids(&db).unwrap(), vec![0]);
```

- [ ] **Step 2:** Add tests that `create_from_ids` leaves an existing destination unchanged and returns an error, and that empty ids return an error and create no file.
- [ ] **Step 3:** Run `cargo test --manifest-path src-tauri/Cargo.toml gm`. Expected: FAIL.
- [ ] **Step 4:** Implement. Duplicates share both surnames, year and `movedata`. Match event and time control with this case-insensitive pattern:

```text
blitz|rapid|bullet|blindfold|armageddon|tie-?break|speed ?chess|titled|play in|champions chess|meltwater|esports|crypto cup|lindores|online|internet|hybrid|banter|global chess league|showdown|freestyle|simul|pro league|airthings|opera euro|skilling|aimchess|chessable masters|clutch|WRBC|iccf|\bcorr\b|corresp|e-?mail|^(3|5|10|15|180|300|600|900)\+
```

- [ ] **Step 5:** Run the Rust tests (PASS), register the command, regenerate bindings. Build from the real Gigabase to a scratch path. Expected: about 232,000 games, and the Gigabase's size and modified time unchanged. Commit "Build a GM theory database from a larger one".

### Task 3: Famous players and model games

**Files:** Modify `src-tauri/src/db/gm.rs`, `main.rs`, `src/bindings/generated.ts`.

**Interfaces:** Produces the command `famous_moves(file: PathBuf, fen: String) -> Result<FamousMoves, Error>`, where `FamousMoves { moves: Vec<FamousMove>, games: Vec<NormalizedGame> }` and `FamousMove { player: String, san: String, total: i32 }`. `games` holds the 10 most recent.

- [ ] **Step 1: Write failing tests.** "Kasparov, Garry", "Kasparov,G" and "Kasparov, G." count as Kasparov. "Kasparov, Sergey", "Karpov, Alexander" and "Carlsen, Torben Erik" do not match. Only moves made by the famous player count, not their opponent's.
- [ ] **Step 2:** Run `cargo test --manifest-path src-tauri/Cargo.toml famous`. Expected: FAIL.
- [ ] **Step 3:** Implement with `next_move_at_fen`, filtering names before reading moves. Tests that need the extension load `../aixchess.duckdb_extension`.
- [ ] **Step 4:** Run the tests (PASS), register, regenerate bindings, commit "Look up famous players' moves in a position".

### Task 4: The generator

**Files:** Create `src/utils/openingLearner.ts`. Test `src/utils/tests/openingLearner.test.ts`.

**Interfaces:** Consumes `positionKey`. Produces:

```ts
export type Size = "essentials" | "standard" | "deep";
export const SIZES: Record<Size, { oneIn: number; lastMove: number }>;
export type MoveStat = { san: string; games: number };
export type Source = "gm" | "masters";
export type LookupResult = { moves: MoveStat[]; source: Source };
export type Lookup = (fen: string) => Promise<LookupResult>;
export function withBackup(primary: Lookup, backup: Lookup, onUnavailable: () => void): Lookup;
export type MyPosition = {
    key: string; fen: string; line: string[]; move: string; candidates: MoveStat[];
    reach: number; closeCall: boolean; fromRepertoire: boolean; stopsHere: boolean; source: Source;
};
export type LearnPlan = { positions: MyPosition[]; lines: string[][]; replyCoverage: number };
export function expandOpening(args: {
    starts: string[][]; color: "white" | "black"; size: Size; lookup: Lookup;
    fixed?: Map<string, string>; rejected?: Map<string, Set<string>>; signal?: AbortSignal;
}): Promise<LearnPlan>;
export function startsForOpening(name: string, pgn: string): string[][];
export function fixedMoves(root: TreeNode, color: "white" | "black"): Map<string, string>;
export function commonStart(starts: string[][]): string[];
```

`line` and `lines` are SAN from the initial position. `fixed` and `rejected` are keyed by `positionKey`. A user's choice in the preview is passed as a `fixed` entry.

- [ ] **Step 1: Write failing tests** with an in-memory lookup:
  - picks the most played move; a tie goes to alphabetical order
  - `fixed` beats popularity and sets `fromRepertoire`; a `rejected` move is skipped, and never offered as a close call
  - drops an opponent reply just under 1/20 for essentials and keeps one at exactly 1/20
  - does not expand 19 games, does expand 20
  - no user move after move 8 / 12 / 18
  - every line ends on a move by the user
  - two move orders to one position give one `MyPosition`
  - a second move with 67 of 100 games is a close call; 66 is not
  - several starts share reach in proportion to their games
  - a rejecting lookup rejects; an aborted signal rejects
  - `withBackup`: 20 GM games never asks the backup; 19 does; the backup is used only with 20 or more games; a failing backup keeps the GM result, calls `onUnavailable` once and is not asked again; a failing primary rejects
  - `startsForOpening("London System", pgn)` returns the spec's three lines; "Caro-Kann Defense" returns one
  - `commonStart` of the London lines is `["d4"]`
- [ ] **Step 2:** Run `pnpm vitest run src/utils/tests/openingLearner.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement as a breadth-first expansion, one ply at a time, adding reach together when paths meet at the same ply. Run lookups for a ply with `Promise.all`. `replyCoverage` is the reach-weighted share of opponent games answered, over opponent positions that were expanded.
- [ ] **Step 4:** Run the tests and `pnpm lint`. Expected: PASS. Commit "Generate opening repertoires from GM games".

### Task 5: Add lines to the tree

**Files:** Modify `src/state/store/tree.ts`. Test `src/utils/tests/store.test.ts`.

**Interfaces:** Produces the store action `addLines(lines: string[][]): void`.

- [ ] **Step 1: Write failing tests.** Adding `[["e4","c6","d4","d5"]]` to an existing 1.e4 e5 keeps `children[0]` as e5 and adds c6 second. Adding it twice changes nothing. `position` and `headers` do not change. An illegal move anywhere throws and leaves the tree unchanged.
- [ ] **Step 2:** Run `pnpm vitest run src/utils/tests/store.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement in a single `set`, appending missing children with `createNode`, playing no sounds, and setting `dirty` only when something was added.
- [ ] **Step 4:** Run the tests (PASS), commit "Add several lines to a tree at once".

### Task 6: Batch engine check

**Files:** Create `src-tauri/src/engine/check.rs`. Modify `src-tauri/src/engine/mod.rs`, `main.rs`, `src/bindings/generated.ts`.

**Interfaces:** Produces the command `check_moves(id: String, engine: String, positions: Vec<CheckPosition>) -> Result<Vec<CheckedPosition>, Error>`, with `CheckPosition { fen: String, moves: Vec<String> }` (UCI, at most 3) and `CheckedPosition { fen: String, best: i32, scores: Vec<i32> }` in centipawns for the side to move. Uses `ProgressEvent` for progress and `cancel_analysis(id)` to stop.

- [ ] **Step 1: Write failing tests** for the pure helper `fn score_from_info(line: &str) -> Option<(u16, String, i32)>`, returning multipv, first move and score: a centipawn line, "mate 3" as 10000, "mate -3" as -10000, and `None` for lowerbound or upperbound lines and lines without a pv.
- [ ] **Step 2:** Run `cargo test --manifest-path src-tauri/Cargo.toml check`. Expected: FAIL.
- [ ] **Step 3:** Implement with `BaseEngine`. Use up to 4 engine processes, and never more than half the CPU cores in total threads, with 2 threads each. Per position: MultiPV 3 for 1000 ms, then 500 ms with `searchmoves` for each requested move not already scored. Send `quit` on finish, cancel or error.
- [ ] **Step 4:** Run the tests (PASS). Check 10 positions with the installed Stockfish, then confirm no engine process remains. Register, regenerate bindings, commit "Check a batch of moves with an engine".

### Task 7: The Learn an opening screen

**Files:** Create `OpeningLearner.tsx` and `GmDatabaseSetup.tsx` in `src/components/panels/practice/`. Modify `RepertoireInfo.tsx`, `src/state/atoms.ts`, `src/utils/openingLearner.ts`, `src/translation/*.json`. Test `src/utils/tests/openingLearner.test.ts`.

**Interfaces:** Consumes everything above. Produces:

```ts
// openingLearner.ts
export function rejectedMoves(plan: LearnPlan, checks: CheckedPosition[]): Map<string, Set<string>>;
// atoms.ts
export const gmDbAtom: Atom<string | null>;       // path of "GM theory.duckdb" when it exists
export const buildDbAtom: Atom<string | null>;    // gmDbAtom, otherwise referenceDbAtom
export const gmSourceDbAtom;                      // stored path of the database it was built from
// OpeningLearner.tsx
props: { gapPath?: number[]; onClose?: () => void }
```

- [ ] **Step 1: Write failing tests** for `rejectedMoves`: a move 30 centipawns worse passes, 31 is rejected, moves with `fromRepertoire` are never rejected, and if all three candidates fail none is rejected.
- [ ] **Step 2:** Run the test (FAIL), implement, run again (PASS).
- [ ] **Step 3:** `GmDatabaseSetup`: a source picker listing databases from `getDatabases()`, defaulting to the largest, and a **Build GM database** button calling `buildGmDatabase` with `GM theory.duckdb` in `getDatabasesDir()`. On success, refresh `gmDbAtom` and show the number of games. On error, show it.
- [ ] **Step 4:** `OpeningLearner` form: opening search using `commands.searchOpeningName` and `commands.getOpeningFromName`, a size `SegmentedControl` defaulting to Standard, and the repertoire's colour as text.
- [ ] **Step 5:** Preview: "{{count}} positions to learn", "Covers {{percent}}% of GM replies", lines with variation names from `commands.getOpeningFromFen`, a source label per line ("GM theory" or "Lichess Masters"), a notice when Lichess could not be reached, "Stops here" where `stopsHere`, and a move picker on close calls. Expanding a row calls `famousMoves` on `gmSourceDbAtom` and lists model games. Open them the way `src/components/panels/database/GamesTable.tsx` does.
- [ ] **Step 6:** Engine check: take the first installed local engine, run `checkMoves`, pass `rejectedMoves` back into `expandOpening`, and check only new positions, for at most 3 rounds. Show progress. **Add to repertoire** is disabled until it finishes. With no engine, or if checking fails, show "Not engine-checked" and allow adding.
- [ ] **Step 7:** Closing, changing options or editing the tree aborts generation and calls `cancelAnalysis`. A result from an aborted run is discarded.
- [ ] **Step 8:** **Add to repertoire** calls `addLines`, and `setStart` for a new repertoire using `commonStart`. In `RepertoireInfo`, read `buildDbAtom`, replace the presets card with `OpeningLearner`, show `GmDatabaseSetup` when there is no GM file, and add **Fill this gap** beside each gap button. It passes the gap's moves as the only start and the whole tree's `fixedMoves`.
- [ ] **Step 9:** Run `pnpm i18n:extract`, `pnpm lint`, `pnpm test`. Expected: PASS. Commit "Add Learn an opening to the Build tab".

### Task 8: Check it in the real app

- [ ] **Step 1:** Back up the user's three real repertoire files, then work only on copies. In `pnpm dev`, build the GM database and confirm the Gigabase is unchanged.
- [ ] **Step 2:** Create Caro-Kann, Queen's Gambit and London repertoires at Standard. Expect the Caro-Kann to include 3.exd5 cxd5 4.Bd3 Nc6 5.c3 Nf6, and the Queen's Gambit to include 2...e6 3.Nc3 Nf6 4.cxd5 exd5 5.Bg5 c6 6.e3. The London must cover all three starting points.
- [ ] **Step 3:** Confirm Train shows the same number of positions as the preview. If not, find out why before continuing.
- [ ] **Step 4:** Use **Fill this gap** on a copy of "Queen's Gambit.pgn". Compare before and after: every original move is still there, in its original order.
- [ ] **Step 5:** Close the preview during engine checks. Confirm nothing was added and no Stockfish process remains.
- [ ] **Step 6:** Run `pnpm test`, `pnpm lint` and `cargo test --manifest-path src-tauri/Cargo.toml`. Expected: PASS. Commit any fixes.
