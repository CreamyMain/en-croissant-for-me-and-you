use super::search::{reference_position, uci_to_san};
use super::*;
use shakmaty::Position;

/// Events too fast, or too engine-assisted, to count as opening theory. Most
/// games carry no time control, so the event name is the best signal. Site is
/// not checked for "Lichess", which also marks over-the-board broadcasts.
const EXCLUDED_EVENTS: &str = r"blitz|rapid|bullet|blindfold|armageddon|tie-?break|speed ?chess|titled|play in|champions chess|meltwater|esports|crypto cup|lindores|online|internet|hybrid|banter|global chess league|showdown|freestyle|simul|pro league|airthings|opera euro|skilling|aimchess|chessable masters|clutch|WRBC|iccf|\bcorr\b|corresp|e-?mail";
const FAST_TIME_CONTROLS: &str = r"blitz|rapid|bullet|corresp|^(3|5|10|15|180|300|600|900)\+";

/// Surnames alone are ambiguous (Sergey Kasparov, Alexander Karpov), so each
/// pattern also needs the first name or its initial.
const FAMOUS_PLAYERS: [(&str, &str); 5] = [
    ("Carlsen", r"^Carlsen, ?M(agnus|\.|$)"),
    ("Caruana", r"^Caruana, ?F(abiano|\.|$)"),
    ("Nakamura", r"^Nakamura, ?H(ikaru|\.|$)"),
    ("Kasparov", r"^Kasparov, ?G(arry|arri|\.|$)"),
    ("Karpov", r"^Karpov, ?A(natoly|\.|$)"),
];

const MODEL_GAMES: usize = 10;

#[derive(Debug, Clone, PartialEq, Serialize, Type)]
pub struct FamousMove {
    pub player: String,
    pub san: String,
    pub total: i32,
}

#[derive(Clone, Serialize, Type)]
pub struct FamousMoves {
    pub moves: Vec<FamousMove>,
    pub games: Vec<NormalizedGame>,
}

/// Copies the strong, recent, slow games of a database into a new one.
#[tauri::command]
#[specta::specta]
pub async fn build_gm_database(
    source: PathBuf,
    destination: PathBuf,
    state: tauri::State<'_, AppState>,
) -> Result<i32, Error> {
    let pool = existing_duckdb_pool(&state, &source)?;
    tokio::task::spawn_blocking(move || {
        let db = pool.get()?;
        let ids = gm_ids(&db)?;
        Ok(collection::create_from_ids(&db, &destination, &ids)? as i32)
    })
    .await
    .map_err(|err| std::io::Error::other(err.to_string()))?
}

/// What a few famous players chose in a position, with games to study.
#[tauri::command]
#[specta::specta]
pub async fn famous_moves(
    file: PathBuf,
    fen: String,
    state: tauri::State<'_, AppState>,
) -> Result<FamousMoves, Error> {
    let pool = existing_duckdb_pool(&state, &file)?;
    tokio::task::spawn_blocking(move || query_famous_moves(&*pool.get()?, &fen))
        .await
        .map_err(|err| std::io::Error::other(err.to_string()))?
}

fn gm_ids(db: &Connection) -> Result<Vec<i32>, Error> {
    let sql = format!(
        "SELECT id FROM games
         WHERE white_rating >= 2400 AND black_rating >= 2400
           AND utc_timestamp >= TIMESTAMP '2015-01-01'
           AND fen IS NULL
           AND ply_count >= 10
           AND NOT regexp_matches(concat_ws(' ', event, site), {}, 'i')
           AND NOT regexp_matches(COALESCE(time_control, ''), {}, 'i')
         QUALIFY row_number() OVER (
             PARTITION BY lower(split_part(white, ',', 1)), lower(split_part(black, ',', 1)),
                 year(utc_timestamp), movedata
             ORDER BY id
         ) = 1
         ORDER BY id",
        sql_literal(EXCLUDED_EVENTS),
        sql_literal(FAST_TIME_CONTROLS)
    );
    let ids = db
        .prepare(&sql)?
        .query_map([], |row| row.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(ids)
}

fn query_famous_moves(db: &Connection, fen: &str) -> Result<FamousMoves, Error> {
    let position = reference_position(fen)?;
    let side = if position.turn().is_white() {
        "white"
    } else {
        "black"
    };
    let cases: String = FAMOUS_PLAYERS
        .iter()
        .map(|(player, pattern)| {
            format!(
                "WHEN regexp_matches({side}, {}) THEN {} ",
                sql_literal(pattern),
                sql_literal(player)
            )
        })
        .collect();
    // Names are cheap to filter; only the matching games have moves decoded.
    let sql = format!(
        "WITH named AS MATERIALIZED (
            SELECT id, utc_timestamp, movedata, fen, CASE {cases} END AS player
            FROM games
            WHERE regexp_matches({side}, '^(Carlsen|Caruana|Nakamura|Kasparov|Karpov),')
        ), moves AS MATERIALIZED (
            SELECT id, utc_timestamp, player, next_move_at_fen(movedata, {}, fen) AS next_move
            FROM named WHERE player IS NOT NULL
        )
        SELECT id, player, next_move FROM moves
        WHERE next_move IS NOT NULL AND next_move <> '*'
        ORDER BY utc_timestamp DESC NULLS LAST, id DESC",
        sql_literal(fen)
    );
    let found = db
        .prepare(&sql)?
        .query_map([], |row| {
            Ok((
                row.get::<_, i32>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut totals: HashMap<(&str, &str), i32> = HashMap::new();
    for (_, player, uci) in &found {
        *totals.entry((player, uci)).or_default() += 1;
    }
    let mut moves: Vec<_> = totals
        .into_iter()
        .map(|((player, uci), total)| FamousMove {
            player: player.to_string(),
            san: uci_to_san(uci, &position),
            total,
        })
        .collect();
    moves.sort_by(|a, b| (b.total, &a.player, &a.san).cmp(&(a.total, &b.player, &b.san)));

    let ids: Vec<_> = found
        .iter()
        .take(MODEL_GAMES)
        .map(|(id, ..)| id.to_string())
        .collect();
    let games = if ids.is_empty() {
        vec![]
    } else {
        db.prepare(&format!(
            "SELECT {GAME_SELECT_COLUMNS} FROM games WHERE id IN ({})
             ORDER BY utc_timestamp DESC NULLS LAST, id DESC",
            ids.join(",")
        ))?
        .query_map([], parse_normalized_game)?
        .collect::<Result<Vec<_>, _>>()?
    };

    Ok(FamousMoves { moves, games })
}

#[cfg(test)]
mod tests {
    use super::collection::create_from_ids;
    use super::*;

    fn database() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("init-database.sql")).unwrap();
        db
    }

    struct Row<'a> {
        white: &'a str,
        ratings: (Option<i32>, Option<i32>),
        date: &'a str,
        fen: Option<&'a str>,
        plies: i32,
        event: &'a str,
        site: &'a str,
        time_control: Option<&'a str>,
        moves: u8,
    }

    const GOOD: Row = Row {
        white: "Keeper, A",
        ratings: (Some(2400), Some(2400)),
        date: "2015-01-01",
        fen: None,
        plies: 10,
        event: "FIDE World Cup 2025",
        site: "Lichess",
        time_control: None,
        moves: 1,
    };

    fn insert(db: &Connection, row: Row) {
        db.execute(
            "INSERT INTO games (white, black, white_rating, black_rating, utc_timestamp, fen,
             ply_count, event, site, time_control, movedata)
             VALUES (?, 'Other, B', ?, ?, ?::TIMESTAMP, ?, ?, ?, ?, ?, ?)",
            params![
                row.white,
                row.ratings.0,
                row.ratings.1,
                row.date,
                row.fen,
                row.plies,
                row.event,
                row.site,
                row.time_control,
                vec![row.moves]
            ],
        )
        .unwrap();
    }

    #[test]
    fn gm_games_are_strong_recent_slow_and_unique() {
        let db = database();
        insert(&db, GOOD);
        insert(
            &db,
            Row {
                time_control: Some("90+30"),
                moves: 2,
                ..GOOD
            },
        );
        // Rejected, one reason each.
        insert(
            &db,
            Row {
                ratings: (Some(2399), Some(2700)),
                moves: 3,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                ratings: (Some(2700), None),
                moves: 4,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                date: "2014-12-31",
                moves: 5,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                fen: Some("8/8/8/8/8/8/8/K1k5 w - - 0 1"),
                moves: 6,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                plies: 9,
                moves: 7,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                event: "World Blitz 2019",
                moves: 8,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                event: "World Rapid 2019",
                moves: 9,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                event: "Titled Tuesday",
                moves: 10,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                site: "ICCF",
                moves: 11,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                time_control: Some("180+2"),
                moves: 12,
                ..GOOD
            },
        );
        insert(
            &db,
            Row {
                white: "KEEPER,A.",
                date: "2015-03-01",
                ..GOOD
            },
        );
        assert_eq!(gm_ids(&db).unwrap(), vec![0, 1]);
    }

    #[test]
    fn creating_from_ids_never_replaces_a_file_or_leaves_an_empty_one() {
        let dir = tempfile::tempdir().unwrap();
        let db = database();
        insert(&db, GOOD);

        let existing = dir.path().join("existing.duckdb");
        std::fs::write(&existing, "mine").unwrap();
        assert!(create_from_ids(&db, &existing, &[0]).is_err());
        assert_eq!(std::fs::read_to_string(&existing).unwrap(), "mine");

        let empty = dir.path().join("empty.duckdb");
        assert!(create_from_ids(&db, &empty, &[]).is_err());
        assert!(!empty.exists());

        let created = dir.path().join("created.duckdb");
        assert_eq!(create_from_ids(&db, &created, &[0]).unwrap(), 1);
        let count: i64 = Connection::open(&created)
            .unwrap()
            .query_row("SELECT COUNT(*) FROM games", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn creating_copies_more_games_than_one_appender_flush() {
        let dir = tempfile::tempdir().unwrap();
        let db = database();
        db.execute_batch(
            "INSERT INTO games (event, white, black, movedata)
             SELECT 'Event ' || i % 900, 'White ' || i % 7000, 'Black ' || i % 9000,
                 (md5(i::VARCHAR) || md5((i + 1)::VARCHAR))::BLOB
             FROM range(450000) t(i)",
        )
        .unwrap();
        let ids: Vec<i32> = (0..450_000).filter(|id| id % 40 != 0).collect();
        let created = dir.path().join("created.duckdb");
        assert_eq!(create_from_ids(&db, &created, &ids).unwrap(), ids.len());
        let count: usize = Connection::open(&created)
            .unwrap()
            .query_row("SELECT COUNT(DISTINCT movedata) FROM games", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(count, ids.len());
    }

    fn database_with_extension() -> Connection {
        let config = Config::default().allow_unsigned_extensions().unwrap();
        let db = Connection::open_in_memory_with_flags(config).unwrap();
        load_aixchess_extension(&db, Path::new("../aixchess.duckdb_extension"))
            .expect("run `pnpm prepare:aix-extension` first");
        db.execute_batch(include_str!("init-database.sql")).unwrap();
        db
    }

    #[test]
    fn famous_moves_count_only_the_players_themselves() {
        let db = database_with_extension();
        {
            let mut appender = game_appender(&db).unwrap();
            for (white, black, date, moves) in [
                ("Kasparov, Garry", "Short, N", "1993.01.01", "1. e4 e5"),
                ("Kasparov,G", "Short, N", "1994.01.01", "1. e4 c5"),
                ("Kasparov, G.", "Short, N", "1995.01.01", "1. d4 d5"),
                ("Kasparov, Sergey", "Short, N", "1996.01.01", "1. c4 e5"),
                ("Karpov, Alexander", "Short, N", "1996.01.01", "1. c4 e5"),
                ("Carlsen, Torben Erik", "Short, N", "1996.01.01", "1. c4 e5"),
                ("Short, N", "Karpov, Anatoly", "1992.01.01", "1. g3 d5"),
            ] {
                let pgn = format!(
                    "[White \"{white}\"]\n[Black \"{black}\"]\n[Date \"{date}\"]\n[Result \"*\"]\n\n{moves} *"
                );
                let game = pgn::parse_single_game(&pgn).unwrap();
                appender
                    .append_row(duckdb::appender_params_from_iter(game.database_values()))
                    .unwrap();
            }
            appender.flush().unwrap();
        }

        let start = Fen::default().to_string();
        let found = query_famous_moves(&db, &start).unwrap();
        let expected = |san: &str, total| FamousMove {
            player: "Kasparov".into(),
            san: san.into(),
            total,
        };
        assert_eq!(found.moves, vec![expected("e4", 2), expected("d4", 1)]);
        let whites: Vec<_> = found.games.iter().map(|g| g.white.as_str()).collect();
        assert_eq!(whites, ["Kasparov, G.", "Kasparov,G", "Kasparov, Garry"]);

        let after_g3 = "rnbqkbnr/pppppppp/8/8/8/6P1/PPPPPP1P/RNBQKBNR b KQkq - 0 1";
        let found = query_famous_moves(&db, after_g3).unwrap();
        assert_eq!(found.moves[0].player, "Karpov");
        assert_eq!(found.moves[0].san, "d5");
    }
}
