use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{AeadInPlace, Tag},
};
use hkdf::Hkdf;
use sha2::Sha256;
use std::io::{self, Read, Write};
use zeroize::Zeroizing;

pub const MEDIA_CHUNK_BYTES: usize = 64 * 1024;
const TAG_BYTES: usize = 16;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MediaKind {
    Original,
    Thumbnail,
    Cover,
}

impl MediaKind {
    fn purpose(self) -> &'static [u8] {
        match self {
            Self::Original => b"xim/media/v1/original",
            Self::Thumbnail => b"xim/media/v1/thumbnail",
            Self::Cover => b"xim/media/v1/cover",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MediaError {
    InvalidLength,
    InvalidIndex,
    Authentication,
    Io(io::ErrorKind),
}

/// Chunk boundaries are derived from the authenticated media size, so the
/// attachment stream cannot choose how its ciphertext will be parsed.
#[derive(Clone, Copy)]
pub struct MediaLayout {
    plaintext_bytes: u64,
}

impl MediaLayout {
    pub fn new(plaintext_bytes: u64) -> Result<Self, MediaError> {
        if plaintext_bytes > u64::from(u32::MAX) * MEDIA_CHUNK_BYTES as u64 {
            return Err(MediaError::InvalidLength);
        }
        Ok(Self { plaintext_bytes })
    }

    pub fn chunk(&self, index: u32) -> Result<(usize, bool), MediaError> {
        let offset = u64::from(index) * MEDIA_CHUNK_BYTES as u64;
        if offset > self.plaintext_bytes || (index != 0 && offset == self.plaintext_bytes) {
            return Err(MediaError::InvalidIndex);
        }
        let remaining = self.plaintext_bytes - offset;
        Ok((
            remaining.min(MEDIA_CHUNK_BYTES as u64) as usize,
            remaining <= MEDIA_CHUNK_BYTES as u64,
        ))
    }
}

pub struct MediaCipher {
    cipher: Aes256Gcm,
    nonce_prefix: [u8; 8],
}

impl MediaCipher {
    pub fn new(
        file_key: &[u8; 32],
        nonce_prefix: [u8; 8],
        kind: MediaKind,
    ) -> Result<Self, MediaError> {
        let mut key = Zeroizing::new([0_u8; 32]);
        Hkdf::<Sha256>::new(None, file_key)
            .expand(kind.purpose(), &mut *key)
            .map_err(|_| MediaError::InvalidLength)?;
        let cipher = Aes256Gcm::new_from_slice(&*key).map_err(|_| MediaError::InvalidLength)?;
        Ok(Self {
            cipher,
            nonce_prefix,
        })
    }

    pub fn ciphertext_len(layout: MediaLayout, index: u32) -> Result<usize, MediaError> {
        let (length, _) = layout.chunk(index)?;
        Ok(length + TAG_BYTES)
    }

    pub fn seal(
        &self,
        layout: MediaLayout,
        index: u32,
        plaintext: &[u8],
    ) -> Result<Vec<u8>, MediaError> {
        let (length, terminal) = layout.chunk(index)?;
        if plaintext.len() != length {
            return Err(MediaError::InvalidLength);
        }
        self.seal_chunk(index, terminal, plaintext)
    }

    pub fn open(
        &self,
        layout: MediaLayout,
        index: u32,
        ciphertext: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>, MediaError> {
        let (length, terminal) = layout.chunk(index)?;
        if ciphertext.len() != length + TAG_BYTES {
            return Err(MediaError::InvalidLength);
        }
        self.open_chunk(index, terminal, ciphertext)
    }

    /// Streams encrypted chunks into a staging destination. Commit the destination
    /// only after this operation succeeds. The source must have the declared length.
    pub fn seal_stream(
        &self,
        layout: MediaLayout,
        mut source: impl Read,
        mut destination: impl Write,
    ) -> Result<(), MediaError> {
        let mut chunk = Zeroizing::new(vec![0; MEDIA_CHUNK_BYTES]);
        for index in 0..u32::MAX {
            let (length, terminal) = layout.chunk(index)?;
            read_exact(&mut source, &mut chunk[..length])?;
            if terminal {
                check_eof(&mut source)?;
            }
            let ciphertext = self.seal(layout, index, &chunk[..length])?;
            destination.write_all(&ciphertext).map_err(io_error)?;
            if terminal {
                return Ok(());
            }
        }
        Err(MediaError::InvalidIndex)
    }

    /// Releases one authenticated chunk at a time and stops at the first error.
    /// A caller that saves the whole object must stage it until the final chunk
    /// and EOF have both been verified.
    pub fn open_stream(
        &self,
        layout: MediaLayout,
        mut source: impl Read,
        mut destination: impl Write,
    ) -> Result<(), MediaError> {
        let mut ciphertext = vec![0; MEDIA_CHUNK_BYTES + TAG_BYTES];
        for index in 0..u32::MAX {
            let (length, terminal) = layout.chunk(index)?;
            let record = &mut ciphertext[..length + TAG_BYTES];
            read_exact(&mut source, record)?;
            let chunk = self.open(layout, index, record)?;
            if terminal {
                check_eof(&mut source)?;
            }
            destination.write_all(&chunk).map_err(io_error)?;
            if terminal {
                return Ok(());
            }
        }
        Err(MediaError::InvalidIndex)
    }

    fn nonce(&self, index: u32) -> Nonce<aes_gcm::aead::consts::U12> {
        let mut nonce = [0_u8; 12];
        nonce[..8].copy_from_slice(&self.nonce_prefix);
        nonce[8..].copy_from_slice(&index.to_be_bytes());
        nonce.into()
    }

    fn validate_chunk(index: u32, length: usize, terminal: bool) -> Result<(), MediaError> {
        if index == u32::MAX && !terminal {
            return Err(MediaError::InvalidIndex);
        }
        if length > MEDIA_CHUNK_BYTES || (!terminal && length != MEDIA_CHUNK_BYTES) {
            return Err(MediaError::InvalidLength);
        }
        Ok(())
    }

    /// Encrypts a single ordered chunk. The caller persists the key and prefix
    /// for resuming this upload and never reuses a chunk index for different data.
    fn seal_chunk(
        &self,
        index: u32,
        terminal: bool,
        plaintext: &[u8],
    ) -> Result<Vec<u8>, MediaError> {
        Self::validate_chunk(index, plaintext.len(), terminal)?;
        let mut chunk = Zeroizing::new(plaintext.to_vec());
        let tag = self
            .cipher
            .encrypt_in_place_detached(&self.nonce(index), &[u8::from(terminal)], &mut chunk)
            .map_err(|_| MediaError::Authentication)?;
        chunk.extend_from_slice(&tag);
        Ok(std::mem::take(&mut *chunk))
    }

    /// Returns plaintext only after authenticating the index and terminal flag.
    /// The file reader must supply the expected index and final length from the
    /// authenticated media description, and check EOF after the terminal chunk.
    fn open_chunk(
        &self,
        index: u32,
        terminal: bool,
        ciphertext: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>, MediaError> {
        let length = ciphertext
            .len()
            .checked_sub(TAG_BYTES)
            .ok_or(MediaError::InvalidLength)?;
        Self::validate_chunk(index, length, terminal)?;
        let (bytes, tag) = ciphertext.split_at(length);
        let mut plaintext = Zeroizing::new(bytes.to_vec());
        self.cipher
            .decrypt_in_place_detached(
                &self.nonce(index),
                &[u8::from(terminal)],
                &mut plaintext,
                Tag::<Aes256Gcm>::from_slice(tag),
            )
            .map_err(|_| MediaError::Authentication)?;
        Ok(plaintext)
    }
}

fn io_error(error: io::Error) -> MediaError {
    MediaError::Io(error.kind())
}

fn read_exact(source: &mut impl Read, chunk: &mut [u8]) -> Result<(), MediaError> {
    match source.read_exact(chunk) {
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => {
            Err(MediaError::InvalidLength)
        }
        Err(error) => Err(io_error(error)),
        Ok(()) => Ok(()),
    }
}

fn check_eof(source: &mut impl Read) -> Result<(), MediaError> {
    match source.read_exact(&mut [0]) {
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => Ok(()),
        Err(error) => Err(io_error(error)),
        Ok(()) => Err(MediaError::InvalidLength),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_chunks_reject_wrong_key_purpose_order_truncation_and_end_marker() {
        let key = [9_u8; 32];
        let original = MediaCipher::new(&key, [2_u8; 8], MediaKind::Original).unwrap();
        let thumb = MediaCipher::new(&key, [2_u8; 8], MediaKind::Thumbnail).unwrap();
        let wrong_key = MediaCipher::new(&[7_u8; 32], [2_u8; 8], MediaKind::Original).unwrap();
        let data = [5_u8; MEDIA_CHUNK_BYTES];
        let encrypted = original.seal_chunk(0, false, &data).unwrap();
        assert_eq!(
            &original.open_chunk(0, false, &encrypted).unwrap()[..],
            &data
        );
        for (cipher, index, terminal) in [
            (&thumb, 0, false),
            (&wrong_key, 0, false),
            (&original, 1, false),
            (&original, 0, true),
        ] {
            assert!(matches!(
                cipher.open_chunk(index, terminal, &encrypted),
                Err(MediaError::Authentication)
            ));
        }
        assert!(
            original
                .open_chunk(0, false, &encrypted[..encrypted.len() - 1])
                .is_err()
        );
        let mut changed = encrypted;
        changed[2] ^= 1;
        assert!(original.open_chunk(0, false, &changed).is_err());
        let final_chunk = original.seal_chunk(1, true, &[]).unwrap();
        assert!(
            original
                .open_chunk(1, true, &final_chunk)
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    fn media_layout_handles_empty_exact_and_partial_terminal_chunks() {
        let cipher = MediaCipher::new(&[7_u8; 32], [2_u8; 8], MediaKind::Cover).unwrap();
        let empty = MediaLayout::new(0).unwrap();
        let ciphertext = cipher.seal(empty, 0, &[]).unwrap();
        assert_eq!(MediaCipher::ciphertext_len(empty, 0), Ok(16));
        assert!(cipher.open(empty, 0, &ciphertext).unwrap().is_empty());
        assert_eq!(empty.chunk(1), Err(MediaError::InvalidIndex));

        let full = MediaLayout::new(MEDIA_CHUNK_BYTES as u64).unwrap();
        assert_eq!(full.chunk(0), Ok((MEDIA_CHUNK_BYTES, true)));
        assert_eq!(full.chunk(1), Err(MediaError::InvalidIndex));

        let partial = MediaLayout::new(MEDIA_CHUNK_BYTES as u64 + 1).unwrap();
        assert_eq!(partial.chunk(0), Ok((MEDIA_CHUNK_BYTES, false)));
        assert_eq!(partial.chunk(1), Ok((1, true)));
        assert_eq!(partial.chunk(2), Err(MediaError::InvalidIndex));
        let ciphertext = cipher.seal(partial, 1, &[42]).unwrap();
        assert_eq!(&cipher.open(partial, 1, &ciphertext).unwrap()[..], &[42]);
        assert!(
            cipher
                .open(partial, 1, &ciphertext[..ciphertext.len() - 1])
                .is_err()
        );
    }
    #[test]
    fn stream_releases_only_verified_chunks_and_rejects_trailing_data() {
        let cipher = MediaCipher::new(&[7; 32], [2; 8], MediaKind::Original).unwrap();
        let plaintext = vec![42; MEDIA_CHUNK_BYTES + 3];
        let layout = MediaLayout::new(plaintext.len() as u64).unwrap();
        let mut ciphertext = Vec::new();
        cipher
            .seal_stream(layout, &plaintext[..], &mut ciphertext)
            .unwrap();
        let mut output = Vec::new();
        cipher
            .open_stream(layout, &ciphertext[..], &mut output)
            .unwrap();
        assert_eq!(output, plaintext);

        let first_record = MediaCipher::ciphertext_len(layout, 0).unwrap();
        for invalid in [
            [ciphertext.clone(), vec![0]].concat(),
            ciphertext[..ciphertext.len() - 1].to_vec(),
            {
                let mut changed = ciphertext.clone();
                changed[first_record] ^= 1;
                changed
            },
        ] {
            output.clear();
            assert!(
                cipher
                    .open_stream(layout, &invalid[..], &mut output)
                    .is_err()
            );
            assert_eq!(output, plaintext[..MEDIA_CHUNK_BYTES]);
        }

        output.clear();
        assert!(
            cipher
                .seal_stream(layout, &plaintext[..plaintext.len() - 1], &mut output)
                .is_err()
        );
        assert_eq!(output.len(), first_record);
    }
}
