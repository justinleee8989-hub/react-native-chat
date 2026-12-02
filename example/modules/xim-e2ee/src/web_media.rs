use crate::media::{MediaCipher, MediaKind, MediaLayout};
use crate::media_range::MediaRange;
use js_sys::Uint8Array;
use wasm_bindgen::prelude::*;
use zeroize::{Zeroize, Zeroizing};

#[wasm_bindgen(getter_with_clone)]
pub struct WebMediaRange {
    pub start: u64,
    pub end: u64,
    pub total: u64,
}

#[wasm_bindgen(js_name = planAttachmentRange)]
pub fn plan_attachment_range(
    total: u64,
    start: u64,
    length: u64,
) -> Result<WebMediaRange, JsError> {
    let range = MediaRange::new(total, start, length)
        .map_err(|_| JsError::new("Invalid attachment range"))?;
    Ok(WebMediaRange {
        start: range.cipher_start,
        end: range.cipher_end,
        total: range.cipher_total,
    })
}

// Callers pass a dedicated key copy. Erase the wasm-bindgen input allocation
// even on rejection; no key or decoded media is returned in an error string.
fn cipher(key: &mut [u8], nonce: &[u8], kind: u8) -> Result<MediaCipher, JsError> {
    let copied = <[u8; 32]>::try_from(&*key).map(Zeroizing::new);
    key.zeroize();
    let copied = copied.map_err(|_| JsError::new("Invalid attachment key"))?;
    let nonce = nonce
        .try_into()
        .map_err(|_| JsError::new("Invalid attachment nonce"))?;
    let kind = match kind {
        0 => MediaKind::Original,
        1 => MediaKind::Thumbnail,
        2 => MediaKind::Cover,
        _ => return Err(JsError::new("Invalid attachment purpose")),
    };
    MediaCipher::new(&copied, nonce, kind).map_err(|_| JsError::new("Invalid attachment key"))
}

#[wasm_bindgen(js_name = openAttachmentRange)]
pub fn open_attachment_range(
    total: u64,
    start: u64,
    length: u64,
    ciphertext: &[u8],
    key: &mut [u8],
    nonce: &[u8],
    kind: u8,
) -> Result<Uint8Array, JsError> {
    let cipher = cipher(key, nonce, kind)?;
    let range = MediaRange::new(total, start, length)
        .map_err(|_| JsError::new("Invalid attachment range"))?;
    let plaintext = range
        .open(&cipher, ciphertext)
        .map_err(|_| JsError::new("Attachment authentication failed"))?;
    // Copy directly into a JS-owned buffer, then wipe the Rust plaintext on drop.
    Ok(Uint8Array::from(plaintext.as_slice()))
}

#[wasm_bindgen(js_name = sealAttachmentChunk)]
pub fn seal_attachment_chunk(
    total: u64,
    index: u32,
    plaintext: &mut [u8],
    key: &mut [u8],
    nonce: &[u8],
    kind: u8,
) -> Result<Uint8Array, JsError> {
    let result = (|| {
        let cipher = cipher(key, nonce, kind)?;
        let layout =
            MediaLayout::new(total).map_err(|_| JsError::new("Invalid attachment size"))?;
        let sealed = cipher
            .seal(layout, index, plaintext)
            .map_err(|_| JsError::new("Invalid attachment chunk"))?;
        Ok(Uint8Array::from(sealed.as_slice()))
    })();
    plaintext.zeroize();
    result
}
