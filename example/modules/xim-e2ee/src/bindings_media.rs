//! Native (uniffi) attachment encryption: stateless, keyed by the file key carried inside a
//! group-key message. Work runs on a dedicated thread, one at a time.

use crate::media::{MediaCipher, MediaError, MediaKind, MediaLayout};
use std::future::{Future, poll_fn};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Poll, Waker};
use std::thread;
use zeroize::Zeroizing;

#[derive(Debug, uniffi::Error)]
pub enum MediaFailure {
    Media,
    Busy,
    Storage,
}

impl std::fmt::Display for MediaFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{self:?}")
    }
}

impl std::error::Error for MediaFailure {}

type Reply<T> = Result<T, MediaFailure>;
type ResultSlot<T> = Arc<Mutex<(Option<Reply<T>>, Option<Waker>)>>;

struct Sender<T>(Option<ResultSlot<T>>);

fn response<T>() -> (Sender<T>, impl Future<Output = Reply<T>>) {
    let state = Arc::new(Mutex::new((None, None::<Waker>)));
    let reader = Arc::clone(&state);
    let result = poll_fn(move |context| {
        let mut state = reader.lock().expect("response state poisoned");
        match state.0.take() {
            Some(value) => Poll::Ready(value),
            None => {
                state.1 = Some(context.waker().clone());
                Poll::Pending
            }
        }
    });
    (Sender(Some(state)), result)
}

impl<T> Sender<T> {
    fn finish(&mut self, value: Reply<T>) {
        let Some(slot) = self.0.take() else {
            return;
        };
        let mut state = slot.lock().expect("response state poisoned");
        state.0 = Some(value);
        let waker = state.1.take();
        drop(state);
        if let Some(waker) = waker {
            waker.wake();
        }
    }
}

impl<T> Drop for Sender<T> {
    fn drop(&mut self) {
        self.finish(Err(MediaFailure::Storage));
    }
}

#[derive(Clone, Copy, uniffi::Enum)]
pub enum AttachmentKind {
    Original,
    Thumbnail,
    Cover,
}

impl From<AttachmentKind> for MediaKind {
    fn from(kind: AttachmentKind) -> Self {
        match kind {
            AttachmentKind::Original => Self::Original,
            AttachmentKind::Thumbnail => Self::Thumbnail,
            AttachmentKind::Cover => Self::Cover,
        }
    }
}

#[derive(uniffi::Record)]
pub struct AttachmentFileRequest {
    pub source: String,
    pub staging: String,
    pub destination: String,
    pub plaintext_bytes: u64,
    pub file_key: Vec<u8>,
    pub nonce_prefix: Vec<u8>,
    pub kind: AttachmentKind,
}

#[derive(uniffi::Record)]
pub struct AttachmentByteRange {
    pub start: u64,
    pub end: u64,
    pub total: u64,
}

#[uniffi::export]
pub fn plan_attachment_range(total: u64, start: u64, length: u64) -> Reply<AttachmentByteRange> {
    let range = crate::media_range::MediaRange::new(total, start, length)
        .map_err(|_| MediaFailure::Media)?;
    Ok(AttachmentByteRange {
        start: range.cipher_start,
        end: range.cipher_end,
        total: range.cipher_total,
    })
}

#[derive(uniffi::Record)]
pub struct AttachmentRangeRequest {
    pub plaintext_bytes: u64,
    pub start: u64,
    pub length: u64,
    pub file_key: Vec<u8>,
    pub nonce_prefix: Vec<u8>,
    pub kind: AttachmentKind,
    pub ciphertext: Vec<u8>,
}

#[uniffi::export]
pub async fn open_attachment_range(request: AttachmentRangeRequest) -> Reply<Vec<u8>> {
    let key = Zeroizing::new(request.file_key);
    let range =
        crate::media_range::MediaRange::new(request.plaintext_bytes, request.start, request.length)
            .map_err(|_| MediaFailure::Media)?;
    if request.ciphertext.len() as u64 != range.cipher_end - range.cipher_start + 1 {
        return Err(MediaFailure::Media);
    }
    let prefix = request
        .nonce_prefix
        .try_into()
        .map_err(|_| MediaFailure::Media)?;
    let slot = MediaWorkerSlot::acquire()?;
    let (mut sender, response) = response();
    thread::Builder::new()
        .name("xim-media-range".into())
        .spawn(move || {
            let result = key
                .as_slice()
                .try_into()
                .map_err(|_| MediaError::InvalidLength)
                .and_then(|file_key| MediaCipher::new(file_key, prefix, request.kind.into()))
                .and_then(|cipher| range.open(&cipher, &request.ciphertext));
            drop(key);
            drop(slot);
            sender.finish(
                result
                    .map(|bytes| bytes.to_vec())
                    .map_err(|_| MediaFailure::Media),
            );
        })
        .map_err(|_| MediaFailure::Storage)?;
    response.await
}

static MEDIA_WORKER_BUSY: AtomicBool = AtomicBool::new(false);

struct MediaWorkerSlot;

impl MediaWorkerSlot {
    fn acquire() -> Reply<Self> {
        MEDIA_WORKER_BUSY
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .map(|_| Self)
            .map_err(|_| MediaFailure::Busy)
    }
}

impl Drop for MediaWorkerSlot {
    fn drop(&mut self) {
        MEDIA_WORKER_BUSY.store(false, Ordering::Release);
    }
}

async fn transform_attachment(request: AttachmentFileRequest, decrypt: bool) -> Reply<()> {
    let key = Zeroizing::new(request.file_key);
    let source = PathBuf::from(request.source);
    let staging = PathBuf::from(request.staging);
    let destination = PathBuf::from(request.destination);
    if !source.is_absolute()
        || !staging.is_absolute()
        || !destination.is_absolute()
        || staging.parent() != destination.parent()
        || source == staging
        || source == destination
        || staging == destination
    {
        return Err(MediaFailure::Media);
    }
    let prefix = request
        .nonce_prefix
        .try_into()
        .map_err(|_| MediaFailure::Media)?;
    let layout = MediaLayout::new(request.plaintext_bytes).map_err(|_| MediaFailure::Media)?;
    let slot = MediaWorkerSlot::acquire()?;
    let (mut sender, response) = response();
    thread::Builder::new()
        .name("xim-media".into())
        .spawn(move || {
            let result = key
                .as_slice()
                .try_into()
                .map_err(|_| MediaError::InvalidLength)
                .and_then(|file_key| MediaCipher::new(file_key, prefix, request.kind.into()))
                .and_then(|cipher| {
                    if decrypt {
                        cipher.open_file(layout, &source, &staging, &destination)
                    } else {
                        cipher.seal_file(layout, &source, &staging, &destination)
                    }
                });
            drop(key);
            drop(slot);
            sender.finish(result.map_err(|_| MediaFailure::Media));
        })
        .map_err(|_| MediaFailure::Storage)?;
    response.await
}

#[uniffi::export]
pub async fn seal_attachment_file(request: AttachmentFileRequest) -> Reply<()> {
    transform_attachment(request, false).await
}

#[uniffi::export]
pub async fn open_attachment_file(request: AttachmentFileRequest) -> Reply<()> {
    transform_attachment(request, true).await
}
