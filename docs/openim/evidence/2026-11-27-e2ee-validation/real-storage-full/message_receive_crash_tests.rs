use super::*;

const GROUP: &[u8] = b"sg_receive_crash#1";
const MESSAGE: &str = "crash-original";
const BODY: &[u8] =
    br#"{"v":1,"id":"crash-original","type":"text","text":"atomic receive fixture"}"#;
const PATH_ENV: &str = "XIM_TEST_RECEIVE_CRASH_PATH";
const PHASE_ENV: &str = "XIM_TEST_RECEIVE_CRASH_PHASE";
const MODE_ENV: &str = "XIM_TEST_RECEIVE_CRASH_MODE";
const EXIT: i32 = 44;

pub(super) fn crash_at(group: &[u8], message: &str, phase: &str) {
    if group == GROUP
        && message == MESSAGE
        && std::env::var_os(PATH_ENV).is_some()
        && std::env::var(PHASE_ENV).is_ok_and(|value| value == phase)
    {
        // Unit-test child only. Exit without unwinding the SQLCipher transaction.
        std::process::exit(EXIT);
    }
}
fn receive(engine: &mut Engine, mode: &str, wire: &[u8]) -> Result<Vec<u8>, EngineError> {
    match mode {
        "device" => engine.decrypt(GROUP, MESSAGE, b"alice:phone", wire),
        "account" => engine.decrypt_for_account(GROUP, MESSAGE, "alice", wire),
        _ => panic!("invalid crash fixture mode"),
    }
}
fn count(engine: &Engine, table: &str) -> i64 {
    // Table names are fixed test constants, never input from the protocol.
    engine
        .connection
        .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .unwrap()
}

#[test]
fn full_receive_recovers_ratchet_message_evidence_and_search_on_both_sides_of_commit() {
    if let Some(path) = std::env::var_os(PATH_ENV) {
        let directory = Path::new(&path);
        let wire = std::fs::read(directory.join("message.mls")).unwrap();
        let mut bob = Engine::open(&directory.join("bob"), &[2; 32], b"bob:phone").unwrap();
        receive(&mut bob, &std::env::var(MODE_ENV).unwrap(), &wire).unwrap();
        panic!("selected crash boundary was not reached");
    }
    for mode in ["device", "account"] {
        for phase in ["before-commit", "after-commit"] {
            let dir = tempfile::tempdir().unwrap();
            let bob_path = dir.path().join("bob");
            let mut alice =
                Engine::open(&dir.path().join("alice"), &[1; 32], b"alice:phone").unwrap();
            let mut bob = Engine::open(&bob_path, &[2; 32], b"bob:phone").unwrap();
            let package = bob.generate_key_package().unwrap();
            let welcome = alice.create_group(GROUP, &package).unwrap();
            bob.join_from_welcome(GROUP, &welcome).unwrap();
            let wire = alice.encrypt(GROUP, BODY).unwrap();
            let next_body =
                br#"{"v":1,"id":"next","type":"text","text":"following ratchet generation"}"#;
            let next = alice.encrypt(GROUP, next_body).unwrap();
            std::fs::write(dir.path().join("message.mls"), &wire).unwrap();
            drop(alice);
            drop(bob);
            let module = module_path!().split_once("::").unwrap().1;
            let test = format!(
                "{module}::full_receive_recovers_ratchet_message_evidence_and_search_on_both_sides_of_commit"
            );
            let status = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", &test])
                .env(PATH_ENV, dir.path())
                .env(PHASE_ENV, phase)
                .env(MODE_ENV, mode)
                .status()
                .unwrap();
            assert_eq!(status.code(), Some(EXIT));
            let mut bob = Engine::open(&bob_path, &[2; 32], b"bob:phone").unwrap();
            let committed = phase == "after-commit";
            assert_eq!(
                bob.projected_message(GROUP, MESSAGE).unwrap().is_some(),
                committed
            );
            assert_eq!(
                bob.message_evidence(GROUP, MESSAGE).unwrap().is_some(),
                committed
            );
            for table in ["xim_message", "xim_message_evidence", "xim_message_search"] {
                assert_eq!(count(&bob, table), if committed { 1 } else { 0 });
            }
            // Before commit this redoes decryption; after commit it returns the
            // authenticated local original without consuming the ratchet twice.
            assert_eq!(receive(&mut bob, mode, &wire).unwrap(), BODY);
            assert_eq!(receive(&mut bob, mode, &wire).unwrap(), BODY);
            for table in ["xim_message", "xim_message_evidence", "xim_message_search"] {
                assert_eq!(count(&bob, table), 1);
            }
            assert_eq!(
                bob.decrypt_for_account(GROUP, "next", "alice", &next)
                    .unwrap(),
                next_body
            );
            drop(bob);
            let bob = Engine::open(&bob_path, &[2; 32], b"bob:phone").unwrap();
            assert_eq!(count(&bob, "xim_message"), 2);
            assert_eq!(count(&bob, "xim_message_evidence"), 2);
            assert_eq!(count(&bob, "xim_message_search"), 2);
        }
    }
}

#[test]
fn sqlite_full_receive_keeps_ratchet_retryable_before_and_after_reopen() {
    for mode in ["device", "account"] {
        for reopen in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            let path = directory.path().join("bob");
            let mut alice =
                Engine::open(&directory.path().join("alice"), &[1; 32], b"alice:phone").unwrap();
            let mut bob = Engine::open(&path, &[2; 32], b"bob:phone").unwrap();
            let package = bob.generate_key_package().unwrap();
            let welcome = alice.create_group(GROUP, &package).unwrap();
            bob.join_from_welcome(GROUP, &welcome).unwrap();
            let body = serde_json::to_vec(&serde_json::json!({
                "v": 1, "id": MESSAGE, "type": "text", "text": "x".repeat(262144)
            }))
            .unwrap();
            let wire = alice.encrypt(GROUP, &body).unwrap();
            let next_body = br#"{"v":1,"id":"next","type":"text","text":"after full disk"}"#;
            let next = alice.encrypt(GROUP, next_body).unwrap();
            bob.connection
                .execute_batch("CREATE TABLE qa_full_probe (value BLOB)")
                .unwrap();
            let scalar = |name: &str| -> i64 {
                let value: rusqlite::types::Value = bob
                    .connection
                    .query_row(&format!("PRAGMA {name}"), [], |row| row.get(0))
                    .unwrap();
                match value {
                    rusqlite::types::Value::Integer(value) => value,
                    rusqlite::types::Value::Text(value) => value.parse().unwrap(),
                    _ => panic!("Unexpected integer pragma value"),
                }
            };
            let previous_limit = scalar("max_page_count");
            let pages = scalar("page_count");
            assert!(scalar("freelist_count") * scalar("page_size") < body.len() as i64);
            // This is a SQLite allocation ceiling on an owned temporary DB,
            // not a full host volume or an injected transaction-abort trigger.
            bob.connection
                .pragma_update(None, "max_page_count", pages)
                .unwrap();
            let error = bob
                .connection
                .execute("INSERT INTO qa_full_probe VALUES (zeroblob(1048576))", [])
                .unwrap_err();
            assert!(matches!(
                error,
                rusqlite::Error::SqliteFailure(code, _)
                    if code.code == rusqlite::ErrorCode::DiskFull
            ));
            assert_eq!(receive(&mut bob, mode, &wire), Err(EngineError::Storage));
            for table in ["xim_message", "xim_message_evidence", "xim_message_search"] {
                assert_eq!(count(&bob, table), 0);
            }
            assert!(bob.projected_message(GROUP, MESSAGE).unwrap().is_none());
            assert!(bob.message_evidence(GROUP, MESSAGE).unwrap().is_none());
            if reopen {
                drop(bob);
                bob = Engine::open(&path, &[2; 32], b"bob:phone").unwrap();
            }
            bob.connection
                .pragma_update(None, "max_page_count", previous_limit)
                .unwrap();
            // The identical ciphertext must remain consumable after storage
            // recovers, including without reopening the engine.
            assert_eq!(receive(&mut bob, mode, &wire).unwrap(), body);
            assert_eq!(receive(&mut bob, mode, &wire).unwrap(), body);
            for table in ["xim_message", "xim_message_evidence", "xim_message_search"] {
                assert_eq!(count(&bob, table), 1);
            }
            assert_eq!(
                bob.decrypt_for_account(GROUP, "next", "alice", &next)
                    .unwrap(),
                next_body
            );
            drop(bob);
            let bob = Engine::open(&path, &[2; 32], b"bob:phone").unwrap();
            for table in ["xim_message", "xim_message_evidence", "xim_message_search"] {
                assert_eq!(count(&bob, table), 2);
            }
        }
    }
}
