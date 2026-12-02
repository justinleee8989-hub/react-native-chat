use crate::media::{MediaCipher, MediaError, MediaLayout};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

impl MediaCipher {
    /// Encrypt an attachment to a private staging file and publish it after
    /// reading its declared length. The source and destinations are app-owned.
    pub fn seal_file(
        &self,
        layout: MediaLayout,
        source: &Path,
        staging: &Path,
        destination: &Path,
    ) -> Result<(), MediaError> {
        let source = File::open(source).map_err(io_error)?;
        write_verified_file(staging, destination, |output| {
            self.seal_stream(layout, source, output)
        })
    }

    /// Decrypt an attachment to a private staging file. An existing destination
    /// is never replaced, and no decoded file is published after a failed check.
    pub fn open_file(
        &self,
        layout: MediaLayout,
        source: &Path,
        staging: &Path,
        destination: &Path,
    ) -> Result<(), MediaError> {
        let source = File::open(source).map_err(io_error)?;
        write_verified_file(staging, destination, |output| {
            self.open_stream(layout, source, output)
        })
    }
}

struct PrivateStaging<'a>(&'a Path);

impl Drop for PrivateStaging<'_> {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0);
    }
}

fn write_verified_file(
    staging: &Path,
    destination: &Path,
    transform: impl FnOnce(&mut BufWriter<File>) -> Result<(), MediaError>,
) -> Result<(), MediaError> {
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(staging)
        .map_err(io_error)?;
    let _cleanup = PrivateStaging(staging);
    #[cfg(test)]
    crash_tests::crash_at(staging, "created");
    let mut output = BufWriter::new(file);
    transform(&mut output)?;
    output.flush().map_err(io_error)?;
    output.get_ref().sync_all().map_err(io_error)?;
    drop(output);
    #[cfg(test)]
    crash_tests::crash_at(staging, "verified");
    publish_verified_file(staging, destination).map_err(io_error)?;
    #[cfg(test)]
    crash_tests::crash_at(destination, "published-unflushed");
    // The file contents were flushed before publication. Also persist the new
    // directory entry before reporting success; a rename/link alone is not a
    // durability acknowledgement. Failure here leaves an unknown publish result.
    sync_parent_directory(destination).map_err(io_error)?;
    #[cfg(test)]
    crash_tests::crash_at(destination, "published");
    Ok(())
}

#[cfg(not(target_os = "android"))]
fn publish_verified_file(staging: &Path, destination: &Path) -> io::Result<()> {
    fs::hard_link(staging, destination)
}

#[cfg(target_os = "android")]
fn publish_verified_file(staging: &Path, destination: &Path) -> io::Result<()> {
    // Android disallows app hard links. The caller uses a unique app-private
    // directory and does not expose the destination until this call returns.
    // Reserve the name exclusively before replacing our own placeholder.
    let reservation = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(destination)?;
    drop(reservation);
    #[cfg(test)]
    crash_tests::crash_at(destination, "reserved");
    if let Err(error) = fs::rename(staging, destination) {
        let _ = fs::remove_file(destination);
        return Err(error);
    }
    Ok(())
}

fn sync_parent_directory(path: &Path) -> io::Result<()> {
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    File::open(parent)?.sync_all()
}

fn io_error(error: io::Error) -> MediaError {
    MediaError::Io(error.kind())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::MediaKind;

    #[test]
    fn file_output_is_published_only_after_verification_and_never_replaces() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source");
        let staging = dir.path().join("staging");
        let sealed = dir.path().join("sealed");
        let output = dir.path().join("output");
        let layout = MediaLayout::new(3).unwrap();
        let cipher = MediaCipher::new(&[2; 32], [3; 8], MediaKind::Original).unwrap();
        fs::write(&source, [1, 2, 3]).unwrap();
        cipher
            .seal_file(layout, &source, &staging, &sealed)
            .unwrap();
        assert!(!staging.exists());
        cipher
            .open_file(layout, &sealed, &staging, &output)
            .unwrap();
        assert_eq!(fs::read(&output).unwrap(), [1, 2, 3]);
        assert_eq!(
            cipher.open_file(layout, &sealed, &staging, &output),
            Err(MediaError::Io(io::ErrorKind::AlreadyExists)),
        );
        assert_eq!(fs::read(&output).unwrap(), [1, 2, 3]);

        let mut corrupt = fs::read(&sealed).unwrap();
        corrupt[0] ^= 1;
        fs::write(&sealed, corrupt).unwrap();
        let rejected = dir.path().join("rejected");
        assert_eq!(
            cipher.open_file(layout, &sealed, &staging, &rejected),
            Err(MediaError::Authentication),
        );
        assert!(!staging.exists());
        assert!(!rejected.exists());
    }
}

#[cfg(test)]
#[path = "media_file_crash_tests.rs"]
mod crash_tests;
