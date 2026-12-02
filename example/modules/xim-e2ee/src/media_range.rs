use crate::media::{MEDIA_CHUNK_BYTES, MediaCipher, MediaError, MediaLayout};
use zeroize::Zeroizing;

const TAG_BYTES: u64 = 16;
pub const MAX_RANGE_BYTES: u64 = 1024 * 1024;

pub struct MediaRange {
    pub cipher_start: u64,
    pub cipher_end: u64,
    pub cipher_total: u64,
    first_chunk: u32,
    last_chunk: u32,
    plaintext_start: u64,
    plaintext_length: u64,
    layout: MediaLayout,
}

impl MediaRange {
    pub fn new(total: u64, start: u64, length: u64) -> Result<Self, MediaError> {
        let layout = MediaLayout::new(total)?;
        if total == 0 && start == 0 && length == 0 {
            return Ok(Self {
                cipher_start: 0,
                cipher_end: TAG_BYTES - 1,
                cipher_total: TAG_BYTES,
                first_chunk: 0,
                last_chunk: 0,
                plaintext_start: 0,
                plaintext_length: 0,
                layout,
            });
        }
        let end = start.checked_add(length).ok_or(MediaError::InvalidLength)?;
        if length == 0 || length > MAX_RANGE_BYTES || start >= total || end > total {
            return Err(MediaError::InvalidLength);
        }
        let chunk_bytes = MEDIA_CHUNK_BYTES as u64;
        let first_chunk = (start / chunk_bytes) as u32;
        let last_chunk = ((end - 1) / chunk_bytes) as u32;
        let stride = chunk_bytes + TAG_BYTES;
        Ok(Self {
            cipher_start: u64::from(first_chunk) * stride,
            cipher_end: u64::from(last_chunk) * stride
                + MediaCipher::ciphertext_len(layout, last_chunk)? as u64
                - 1,
            cipher_total: total + total.div_ceil(chunk_bytes) * TAG_BYTES,
            first_chunk,
            last_chunk,
            plaintext_start: start,
            plaintext_length: length,
            layout,
        })
    }

    /// Return bytes only after every intersecting chunk authenticates. The final
    /// chunk flag and exact size still come from the MLS-authenticated descriptor.
    pub fn open(
        &self,
        cipher: &MediaCipher,
        ciphertext: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>, MediaError> {
        if ciphertext.len() as u64 != self.cipher_end - self.cipher_start + 1 {
            return Err(MediaError::InvalidLength);
        }
        let mut output = Zeroizing::new(Vec::with_capacity(self.plaintext_length as usize));
        let mut offset = 0;
        for index in self.first_chunk..=self.last_chunk {
            let length = MediaCipher::ciphertext_len(self.layout, index)?;
            let plaintext =
                cipher.open(self.layout, index, &ciphertext[offset..offset + length])?;
            let start = u64::from(index) * MEDIA_CHUNK_BYTES as u64;
            let from = self.plaintext_start.saturating_sub(start) as usize;
            let to = (self.plaintext_start + self.plaintext_length - start)
                .min(plaintext.len() as u64) as usize;
            output.extend_from_slice(&plaintext[from..to]);
            offset += length;
        }
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::MediaKind;

    #[test]
    fn empty_export_authenticates_its_terminal_tag() {
        let cipher = MediaCipher::new(&[7; 32], [8; 8], MediaKind::Original).unwrap();
        let layout = MediaLayout::new(0).unwrap();
        let range = MediaRange::new(0, 0, 0).unwrap();
        let sealed = cipher.seal(layout, 0, &[]).unwrap();
        assert_eq!(range.cipher_total, 16);
        assert!(range.open(&cipher, &sealed).unwrap().is_empty());
        assert!(range.open(&cipher, &[]).is_err());
        let mut invalid = sealed;
        invalid[0] ^= 1;
        assert!(range.open(&cipher, &invalid).is_err());
    }

    #[test]
    fn random_access_authenticates_full_chunks_and_returns_only_requested_bytes() {
        let plaintext: Vec<u8> = (0..(MEDIA_CHUNK_BYTES * 2 + 37))
            .map(|index| (index % 251) as u8)
            .collect();
        let layout = MediaLayout::new(plaintext.len() as u64).unwrap();
        let cipher = MediaCipher::new(&[7; 32], [8; 8], MediaKind::Original).unwrap();
        let mut encrypted = Vec::new();
        cipher
            .seal_stream(layout, plaintext.as_slice(), &mut encrypted)
            .unwrap();
        for (start, length) in [(0, 1), (65535, 2), (65536, 65537), (131100, 9)] {
            let range = MediaRange::new(plaintext.len() as u64, start, length).unwrap();
            assert_eq!(range.cipher_total as usize, encrypted.len());
            let bytes = &encrypted[range.cipher_start as usize..=range.cipher_end as usize];
            let opened = range.open(&cipher, bytes).unwrap();
            assert_eq!(
                &*opened,
                &plaintext[start as usize..(start + length) as usize]
            );
            let mut corrupted = bytes.to_vec();
            *corrupted.last_mut().unwrap() ^= 1;
            assert!(range.open(&cipher, &corrupted).is_err());
            assert!(range.open(&cipher, &bytes[..bytes.len() - 1]).is_err());
        }
    }

    #[test]
    fn invalid_or_unbounded_ranges_and_wrong_file_keys_are_rejected() {
        for (total, start, length) in [
            (0, 0, 1),
            (10, 10, 1),
            (10, 0, 0),
            (10, 9, 2),
            (u64::MAX, 0, 1),
            (2000000, 0, MAX_RANGE_BYTES + 1),
        ] {
            assert!(MediaRange::new(total, start, length).is_err());
        }
        let cipher = MediaCipher::new(&[7; 32], [8; 8], MediaKind::Original).unwrap();
        let encrypted = cipher
            .seal(MediaLayout::new(3).unwrap(), 0, b"abc")
            .unwrap();
        let wrong = MediaCipher::new(&[6; 32], [8; 8], MediaKind::Original).unwrap();
        assert!(
            MediaRange::new(3, 1, 1)
                .unwrap()
                .open(&wrong, &encrypted)
                .is_err()
        );
    }
}
