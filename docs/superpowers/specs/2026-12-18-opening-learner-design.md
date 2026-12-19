# Opening learner: design

Approved 2026-12-18. Branch `opening-learner`, from `master`.

## Intent

Pick an opening by name and get a repertoire of established theory to learn in the Train tab, or fill the gaps in a repertoire that already exists. This is for learning openings, so the user's rating and games are never used.

**Non-goals for version one:** engine moves past the end of theory, traps and common beginner mistakes, and changing moves already in a repertoire.

**It has failed if** it replaces a move the user already had, changes the Gigabase, or reports a position as covered because a lookup failed.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **GM file built from the Gigabase (chosen)** | Offline, 0.02 s per position, fills gaps. Needs a one-time build. |
| Lichess masters, live | 9–15 times more games than the 2500+ pool, but needs internet. |
| Fixed presets | Simplest, but cannot fill gaps. |

## Rules

**GM database.** A new file, `GM theory.duckdb`, in the databases folder. It includes games where both players are 2400+, dated 2015-01-01 or later, from the normal starting position, with at least 10 plies. Duplicates are dropped. Blitz, rapid, bullet, blindfold, online-event and correspondence games are excluded by event name and time control. Site is not used for online games, because "Lichess" also marks broadcasts of over-the-board events.

**User's moves.** One per position: the most played. If Stockfish finds it more than 30 centipawns worse than the best move, use the next most played move that passes. If none of the top three passes, keep the most played and mark it. A move already in the repertoire always wins.

**Close calls.** If the second move has at least two thirds of the top move's games and passes the engine check, the preview offers a choice. The most played is preselected.

**Opponent's moves.** Kept while their reach probability is at least 1 in N. The user's moves count as certain, and opponent moves are weighted by frequency.

| Size | N | Last move number |
|---|---|---|
| Essentials | 20 | 8 |
| Standard | 50 | 12 |
| Deep | 200 | 18 |

**Backup source.** Where the GM file has fewer than 20 games, ask the Lichess Masters explorer. If it has at least 20, use its moves and label them "Lichess Masters". If it is offline, refuses or is slow, the line ends there, the preview says so, and it is not asked again for that preview. Only the position is sent.

**End of theory.** A position with fewer than 20 games in both sources is not expanded. Every line ends on a move by the user. Lines that end right after leaving the main line are marked as stopping there.

**Transpositions.** Positions match on board, side to move, castling and en passant, ignoring move counters. A repeated position is expanded once.

**Starting points.** An opening name gives one starting position, except the London, which has three: 1.d4 d5 2.Nf3 Nf6 3.Bf4, 1.d4 Nf6 2.Nf3 g6 3.Bf4, and 1.d4 Nf6 2.Nf3 e6 3.Bf4. Their shared beginning becomes the repertoire's Start position.

**Famous players.** Carlsen, Caruana, Nakamura, Kasparov and Karpov. Shown as information, with model games that open in a tab. Looked up in the source database, because the GM file starts in 2015.

**Failed lookups.** Show an error and Retry. Never count as covered.

## Build tab

- Empty repertoire: "Learn an opening" replaces the three presets. It has opening search, size, the repertoire's colour, number of positions to learn, share of GM replies covered, and a preview. Nothing is saved until **Add to repertoire**.
- Existing repertoire: **Fill this gap** sits beside Next gap and Biggest gap and opens the same preview.
- No GM file: a **Build GM database** button, with a choice of source database.
- The Build tab reads the GM file when there is one, otherwise the reference database. The app-wide reference database setting is not changed.

## Calls made while writing this up

- The preview appears straight away from GM data, and engine checks then run in the background. **Add to repertoire** waits for them.
- With no local engine installed, lines can still be added, marked "Not engine-checked".
- To rebuild the GM file, delete it on the Databases page and build it again.

## Evidence

The prototype used three openings, with GM games from July 2025 on held out. At 1 in 20, 50 and 200 the positions to learn were 28 / 57 / 69 (London, first starting point only), 23 / 83 / 237 (Queen's Gambit) and 35 / 74 / 145 (Caro-Kann). Those counts had no move-number limit, so real ones will be lower. The engine rule rejected 1 of 214 moves.
