use super::*;
use crate::media::MediaKind;
use crate::test_spawn::CrashChild;
use std::os::unix::fs::PermissionsExt;

const PATH_ENV: &str = "XIM_TEST_MEDIA_CRASH_PATH";
const OP_ENV: &str = "XIM_TEST_MEDIA_CRASH_OPERATION";
const PHASE_ENV: &str = "XIM_TEST_MEDIA_CRASH_PHASE";
const EXIT: i32 = 58;

pub(super) fn crash_at(path: &Path, phase: &str) {
    if std::env::var_os(PATH_ENV).is_some_and(|value| path.parent() == Some(Path::new(&value)))
        && std::env::var(PHASE_ENV).is_ok_and(|value| value == phase)
    {
        std::process::exit(EXIT);
    }
}

fn cipher() -> MediaCipher {
    MediaCipher::new(&[2; 32], [3; 8], MediaKind::Original).unwrap()
}
fn transform(path: &Path, operation: &str, staging: &str) -> Result<(), MediaError> {
    let layout = MediaLayout::new(70_000).unwrap();
    if operation == "seal" {
        cipher().seal_file(
            layout,
            &path.join("source"),
            &path.join(staging),
            &path.join("output"),
        )
    } else {
        cipher().open_file(
            layout,
            &path.join("sealed"),
            &path.join(staging),
            &path.join("output"),
        )
    }
}

#[test]
fn interrupted_media_publishes_only_a_complete_authenticated_file() {
    if let Some(path) = std::env::var_os(PATH_ENV) {
        transform(Path::new(&path), &std::env::var(OP_ENV).unwrap(), "staging").unwrap();
        panic!("selected media crash boundary was not reached");
    }
    let phases = if cfg!(target_os = "android") {
        vec![
            "created",
            "verified",
            "reserved",
            "published-unflushed",
            "published",
        ]
    } else {
        vec!["created", "verified", "published-unflushed", "published"]
    };
    for operation in ["seal", "open"] {
        for phase in &phases {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path();
            let body = vec![0x5a; 70_000];
            fs::write(path.join("source"), &body).unwrap();
            cipher()
                .seal_file(
                    MediaLayout::new(body.len() as u64).unwrap(),
                    &path.join("source"),
                    &path.join("prepare"),
                    &path.join("sealed"),
                )
                .unwrap();
            let sealed = fs::read(path.join("sealed")).unwrap();
            let module = module_path!().split_once("::").unwrap().1;
            let name =
                format!("{module}::interrupted_media_publishes_only_a_complete_authenticated_file");
            let status = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", &name])
                .env(PATH_ENV, path)
                .env(OP_ENV, operation)
                .env(PHASE_ENV, phase)
                .crash_status()
                .unwrap();
            assert_eq!(status.code(), Some(EXIT), "{operation}/{phase}");
            let output = path.join("output");
            if matches!(*phase, "published" | "published-unflushed") {
                // A process exit does not simulate power loss. Before directory
                // fsync the complete output is visible, but not yet acknowledged
                // as durable; a retry still must not overwrite that output.
                let expected = if operation == "seal" { &sealed } else { &body };
                assert!(fs::read(&output).unwrap() == *expected);
                assert_eq!(
                    fs::metadata(&output).unwrap().permissions().mode() & 0o777,
                    0o600
                );
                assert!(transform(path, operation, "retry-staging").is_err());
                assert!(fs::read(&output).unwrap() == *expected);
                assert!(!path.join("retry-staging").exists());
            } else {
                // Android's exclusive reservation is private and empty until the
                // rename. The upload reader must reject it by authenticated size.
                if *phase == "reserved" {
                    assert_eq!(fs::metadata(&output).unwrap().len(), 0);
                } else {
                    assert!(!output.exists());
                }
                let staging = path.join("staging");
                assert!(staging.exists());
                assert_eq!(
                    fs::metadata(&staging).unwrap().permissions().mode() & 0o777,
                    0o600
                );
                // An unknown result never silently overwrites an old staging file.
                assert_eq!(
                    transform(path, operation, "staging"),
                    Err(MediaError::Io(io::ErrorKind::AlreadyExists))
                );
            }
        }
    }
}

#[test]
fn authentication_failure_in_a_later_chunk_does_not_publish_earlier_plaintext() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path();
    fs::write(path.join("source"), vec![0x5a; 70_000]).unwrap();
    cipher()
        .seal_file(
            MediaLayout::new(70_000).unwrap(),
            &path.join("source"),
            &path.join("prepare"),
            &path.join("sealed"),
        )
        .unwrap();
    let mut damaged = fs::read(path.join("sealed")).unwrap();
    *damaged.last_mut().unwrap() ^= 1;
    fs::write(path.join("sealed"), damaged).unwrap();
    assert_eq!(
        transform(path, "open", "staging"),
        Err(MediaError::Authentication)
    );
    assert!(!path.join("staging").exists());
    assert!(!path.join("output").exists());
}
