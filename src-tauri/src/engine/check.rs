use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use specta::Type;

use super::{normalize_uci_moves_for_fen, BaseEngine};
use crate::{error::Error, progress::update_progress, AppState};

const MATE_SCORE: i32 = 10_000;
const BEST_MOVES_MS: u32 = 1000;
const SINGLE_MOVE_MS: u32 = 500;
/// How long an engine may overrun before it counts as hung.
const GRACE: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Deserialize, Type)]
pub struct CheckPosition {
    pub fen: String,
    pub moves: Vec<String>,
}

/// Centipawns for the side to move. `scores` matches the requested moves.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
pub struct CheckedPosition {
    pub fen: String,
    pub best: i32,
    pub scores: Vec<i32>,
}

/// Compares candidate moves with the engine's best in many positions.
/// `cancel_analysis` with the same id stops it.
#[tauri::command]
#[specta::specta]
pub async fn check_moves(
    id: String,
    engine: String,
    positions: Vec<CheckPosition>,
    state: tauri::State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Vec<CheckedPosition>, Error> {
    let cancelled = Arc::new(AtomicBool::new(false));
    state
        .analysis_cancel_flags
        .insert(id.clone(), cancelled.clone());
    let total = positions.len();
    let result = check_all(PathBuf::from(engine), positions, cancelled, |done| {
        let percent = done as f32 / total as f32 * 100.0;
        update_progress(&state.progress_state, &app, id.clone(), percent, false)
    })
    .await;
    state.analysis_cancel_flags.remove(&id);
    let _ = update_progress(&state.progress_state, &app, id, 100.0, true);
    result
}

async fn check_all(
    engine: PathBuf,
    positions: Vec<CheckPosition>,
    cancelled: Arc<AtomicBool>,
    on_progress: impl Fn(usize) -> Result<(), Error>,
) -> Result<Vec<CheckedPosition>, Error> {
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    let workers = (cores / 4).clamp(1, 4).min(positions.len());
    let threads = if cores >= 4 { 2 } else { 1 };

    let positions = Arc::new(positions);
    let next = Arc::new(AtomicUsize::new(0));
    let (sender, mut receiver) = tokio::sync::mpsc::unbounded_channel();
    // Dropping the set on an early return aborts the workers, and dropping a
    // worker's engine kills its process.
    let mut tasks = tokio::task::JoinSet::new();
    for _ in 0..workers {
        let (engine, positions, next, cancelled, sender) = (
            engine.clone(),
            positions.clone(),
            next.clone(),
            cancelled.clone(),
            sender.clone(),
        );
        tasks.spawn(async move {
            let result = async {
                let mut engine = start_engine(engine, threads).await?;
                loop {
                    let index = next.fetch_add(1, Ordering::SeqCst);
                    let Some(position) = positions.get(index) else {
                        return engine.quit().await;
                    };
                    if cancelled.load(Ordering::SeqCst) {
                        return Err(Error::AnalysisCancelled);
                    }
                    let checked = check_position(&mut engine, position).await?;
                    let _ = sender.send(Ok((index, checked)));
                }
            }
            .await;
            if let Err(error) = result {
                let _ = sender.send(Err(error));
            }
        });
    }
    drop(sender);

    let mut checked = vec![None; positions.len()];
    let mut done = 0;
    while done < positions.len() {
        let message = tokio::select! {
            message = receiver.recv() => message,
            _ = wait_for_cancel(&cancelled) => return Err(Error::AnalysisCancelled),
        };
        let (index, position) = message.ok_or(Error::EngineDisconnected)??;
        checked[index] = Some(position);
        done += 1;
        on_progress(done)?;
    }
    while tasks.join_next().await.is_some() {}
    Ok(checked.into_iter().flatten().collect())
}

async fn wait_for_cancel(cancelled: &AtomicBool) {
    while !cancelled.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

async fn start_engine(path: PathBuf, threads: u32) -> Result<BaseEngine, Error> {
    let mut engine = BaseEngine::spawn(path).await?;
    tokio::time::timeout(GRACE, engine.init_uci())
        .await
        .map_err(|_| Error::EngineDisconnected)??;
    engine.set_option("Threads", threads).await?;
    engine.set_option("Hash", 64).await?;
    engine.set_option("MultiPV", 3).await?;
    Ok(engine)
}

async fn check_position(
    engine: &mut BaseEngine,
    position: &CheckPosition,
) -> Result<CheckedPosition, Error> {
    engine.set_position(&position.fen, &[]).await?;
    let lines = search(engine, BEST_MOVES_MS, None).await?;
    let best = lines.first().ok_or(Error::NoMovesFound)?.1;

    let mut scores = Vec::with_capacity(position.moves.len());
    for requested in &position.moves {
        let uci =
            normalize_uci_moves_for_fen(&position.fen, std::slice::from_ref(requested))?.remove(0);
        let known = lines.iter().find(|(line, _)| *line == uci);
        let score = match known {
            Some((_, score)) => *score,
            None => {
                let only = search(engine, SINGLE_MOVE_MS, Some(&uci)).await?;
                only.first().ok_or(Error::NoMovesFound)?.1
            }
        };
        scores.push(score);
    }
    Ok(CheckedPosition {
        fen: position.fen.clone(),
        best,
        scores,
    })
}

/// Returns the last score of each line, best first.
async fn search(
    engine: &mut BaseEngine,
    millis: u32,
    only: Option<&str>,
) -> Result<Vec<(String, i32)>, Error> {
    let command = match only {
        Some(uci) => format!("go movetime {millis} searchmoves {uci}"),
        None => format!("go movetime {millis}"),
    };
    engine.send(&command).await?;

    let read = async {
        let reader = engine.reader_mut().ok_or(Error::EngineDisconnected)?;
        let mut lines: Vec<(String, i32)> = Vec::new();
        while let Some(line) = reader.next_line().await? {
            if line.starts_with("bestmove") {
                return Ok(lines);
            }
            let Some((multipv, uci, score)) = score_from_info(&line) else {
                continue;
            };
            let index = multipv as usize - 1;
            if index < lines.len() {
                lines[index] = (uci, score);
            } else if index == lines.len() {
                lines.push((uci, score));
            }
        }
        Err(Error::EngineDisconnected)
    };
    tokio::time::timeout(Duration::from_millis(millis.into()) + GRACE, read)
        .await
        .map_err(|_| Error::EngineDisconnected)?
}

/// Reads (line number, first move, centipawns) from a UCI info line. Bounds
/// are skipped: they are not yet the move's score.
fn score_from_info(line: &str) -> Option<(u16, String, i32)> {
    let words: Vec<&str> = line.split_whitespace().collect();
    if words.first() != Some(&"info")
        || words.contains(&"lowerbound")
        || words.contains(&"upperbound")
    {
        return None;
    }
    let after = |name: &str| {
        let index = words.iter().position(|word| *word == name)?;
        words.get(index + 1).copied()
    };
    let uci = after("pv")?.to_string();
    let multipv = after("multipv").map_or(Some(1), |n| n.parse().ok().filter(|n| *n > 0))?;
    let score_at = words.iter().position(|word| *word == "score")?;
    let value: i32 = words.get(score_at + 2)?.parse().ok()?;
    let score = match *words.get(score_at + 1)? {
        "cp" => value,
        "mate" if value > 0 => MATE_SCORE,
        "mate" => -MATE_SCORE,
        _ => return None,
    };
    Some((multipv, uci, score))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_scores_from_info_lines() {
        let read = |line| score_from_info(line);
        assert_eq!(
            read("info depth 20 seldepth 30 multipv 2 score cp -35 nodes 9 pv e2e4 e7e5"),
            Some((2, "e2e4".into(), -35))
        );
        assert_eq!(
            read("info depth 20 score cp 12 wdl 100 800 100 nodes 9 pv d2d4"),
            Some((1, "d2d4".into(), 12))
        );
        assert_eq!(
            read("info depth 9 multipv 1 score mate 3 pv h5f7"),
            Some((1, "h5f7".into(), 10_000))
        );
        assert_eq!(
            read("info depth 9 multipv 1 score mate -3 pv a2a3"),
            Some((1, "a2a3".into(), -10_000))
        );
    }

    #[test]
    fn ignores_lines_without_an_exact_score_and_move() {
        for line in [
            "info depth 20 multipv 1 score cp 35 lowerbound nodes 9 pv e2e4",
            "info depth 20 multipv 1 score cp 35 upperbound nodes 9 pv e2e4",
            "info depth 20 currmove e2e4 currmovenumber 1",
            "info depth 0 score mate 0",
            "info string NNUE evaluation",
            "bestmove e2e4",
        ] {
            assert_eq!(score_from_info(line), None, "{line}");
        }
    }

    /// Needs a real engine: set CHECK_ENGINE to its path and run with --ignored.
    #[tokio::test]
    #[ignore]
    async fn checks_moves_with_a_real_engine() {
        let engine = PathBuf::from(std::env::var("CHECK_ENGINE").unwrap());
        // White can take a free queen, castle, or play a quiet move.
        let free_queen = "r1b1kbnr/pppp1ppp/2n5/4p1q1/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4";
        let position = CheckPosition {
            fen: free_queen.into(),
            moves: vec!["f3g5".into(), "e1h1".into(), "a2a3".into()],
        };
        let running = Arc::new(AtomicBool::new(false));
        let checked = check_all(engine.clone(), vec![position.clone(); 10], running, |_| {
            Ok(())
        })
        .await
        .unwrap();
        assert_eq!(checked.len(), 10);
        for result in checked {
            assert_eq!(result.best, result.scores[0]);
            assert!(result.best > 500);
            assert!(result.scores[1] < result.best - 300);
            assert!(result.scores[2] < result.best - 300);
        }

        let cancelled = Arc::new(AtomicBool::new(false));
        let flag = cancelled.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(1500)).await;
            flag.store(true, Ordering::SeqCst);
        });
        let started = std::time::Instant::now();
        let stopped = check_all(engine, vec![position; 100], cancelled, |_| Ok(())).await;
        assert!(matches!(stopped, Err(Error::AnalysisCancelled)));
        assert!(started.elapsed() < Duration::from_secs(4));
    }
}
