//! Crash tests re-run this test binary in a child process. Spawns are serialized so a
//! child never inherits a file another test thread is still writing.

use std::{
    io,
    process::{Command, ExitStatus},
    sync::RwLock,
};

pub(crate) static SPAWN: RwLock<()> = RwLock::new(());

pub(crate) trait CrashChild {
    /// Runs the child to completion. Only the spawn itself is exclusive.
    fn crash_status(&mut self) -> io::Result<ExitStatus>;
}

impl CrashChild for Command {
    fn crash_status(&mut self) -> io::Result<ExitStatus> {
        let mut child = {
            let _spawning = SPAWN.write().unwrap_or_else(|error| error.into_inner());
            self.spawn()?
        };
        child.wait()
    }
}
