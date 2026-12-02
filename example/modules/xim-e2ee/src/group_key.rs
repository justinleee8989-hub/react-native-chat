//! Group-key encryption (docs/openim/XIM_E2EE_GROUP_KEY_DESIGN_2026-12-02.md).
//!
//! Every conversation has numbered 32-byte group keys. A group key is sealed to each member
//! account's encryption key (AEK, X25519) and once to the platform audit key; messages are
//! AES-256-GCM under a key derived from the group key and signed by the sending device (Ed25519),
//! so members sharing the key still cannot speak for each other.
//!
//! Sealing ("xim seal v2"): a fresh X25519 key pair, then HKDF-SHA256 over the shared secret with
//! both public keys as salt gives the AES-256-GCM key and nonce. The chat server implements the
//! same construction with the Go standard library to open audit copies.
//!
//! Every function here is pure: the caller keeps keys and decides what is current.

use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use hkdf::Hkdf;
use sha2::Sha256;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

pub const KEY_SIZE: usize = 32;
pub const NONCE_SIZE: usize = 12;
pub const SIGNATURE_SIZE: usize = 64;
const TAG_SIZE: usize = 16;
/// Ephemeral public key in front of the AES-GCM ciphertext and tag.
pub const SEAL_OVERHEAD: usize = KEY_SIZE + TAG_SIZE;
/// Largest message plaintext accepted (the chat envelope limit is 1 MiB of JSON).
pub const MAX_MESSAGE: usize = 512 * 1024;
const MAX_FIELD: usize = 256;

#[derive(Debug, Eq, PartialEq, Clone, Copy)]
pub enum GroupKeyError {
    /// An input had the wrong size or an empty or oversized identifier.
    Invalid,
    /// A sealed key or message did not open: wrong key, wrong context, or tampered bytes.
    Decrypt,
    /// The sending device's signature did not verify.
    Signature,
    /// The platform's random source failed.
    Random,
}

impl std::fmt::Display for GroupKeyError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(match self {
            Self::Invalid => "group key input is invalid",
            Self::Decrypt => "group key data did not decrypt",
            Self::Signature => "message signature is invalid",
            Self::Random => "random source unavailable",
        })
    }
}

impl std::error::Error for GroupKeyError {}

type Result<T> = std::result::Result<T, GroupKeyError>;

fn random<const N: usize>() -> Result<Zeroizing<[u8; N]>> {
    let mut bytes = Zeroizing::new([0u8; N]);
    getrandom::getrandom(bytes.as_mut()).map_err(|_| GroupKeyError::Random)?;
    Ok(bytes)
}

fn array<const N: usize>(bytes: &[u8]) -> Result<[u8; N]> {
    bytes.try_into().map_err(|_| GroupKeyError::Invalid)
}

/// Fields are length-prefixed so no two different contexts encode to the same bytes.
fn context(label: &str, fields: &[&[u8]]) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(label.len() + fields.iter().map(|f| f.len() + 4).sum::<usize>());
    out.extend_from_slice(label.as_bytes());
    for field in fields {
        if field.is_empty() || field.len() > MAX_FIELD {
            return Err(GroupKeyError::Invalid);
        }
        out.extend_from_slice(&(field.len() as u32).to_be_bytes());
        out.extend_from_slice(field);
    }
    Ok(out)
}

/// A new random group key, or a new AEK secret.
pub fn generate_key() -> Result<Zeroizing<[u8; KEY_SIZE]>> {
    random()
}

/// The public half of an AEK (or audit) secret.
pub fn public_key(secret: &[u8]) -> Result<[u8; KEY_SIZE]> {
    let secret = StaticSecret::from(array::<KEY_SIZE>(secret)?);
    Ok(PublicKey::from(&secret).to_bytes())
}

fn seal_keys(shared: &[u8; 32], ephemeral: &[u8; 32], recipient: &[u8; 32], info: &[u8]) -> Result<(Zeroizing<[u8; 32]>, [u8; NONCE_SIZE])> {
    if shared.iter().all(|byte| *byte == 0) {
        // A low-order recipient key gives an all-zero secret; refuse it instead of sealing in the clear.
        return Err(GroupKeyError::Invalid);
    }
    let mut salt = [0u8; 64];
    salt[..32].copy_from_slice(ephemeral);
    salt[32..].copy_from_slice(recipient);
    let mut okm = Zeroizing::new([0u8; 44]);
    let mut label = b"xim/seal/v2".to_vec();
    label.extend_from_slice(info);
    Hkdf::<Sha256>::new(Some(&salt), shared).expand(&label, okm.as_mut()).map_err(|_| GroupKeyError::Invalid)?;
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&okm[..32]);
    Ok((key, array(&okm[32..])?))
}

fn seal_with(ephemeral: &StaticSecret, recipient: &[u8], info: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
    let recipient = array::<KEY_SIZE>(recipient)?;
    let ephemeral_public = PublicKey::from(ephemeral).to_bytes();
    let shared = Zeroizing::new(ephemeral.diffie_hellman(&PublicKey::from(recipient)).to_bytes());
    let (key, nonce) = seal_keys(&shared, &ephemeral_public, &recipient, info)?;
    let sealed = Aes256Gcm::new_from_slice(key.as_ref())
        .map_err(|_| GroupKeyError::Invalid)?
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: plaintext, aad: info })
        .map_err(|_| GroupKeyError::Invalid)?;
    let mut out = Vec::with_capacity(KEY_SIZE + sealed.len());
    out.extend_from_slice(&ephemeral_public);
    out.extend_from_slice(&sealed);
    Ok(out)
}

/// Seal `plaintext` to an X25519 public key. `info` binds the copy to what it is for; opening it
/// with any other `info` fails.
pub fn seal(recipient: &[u8], info: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
    let ephemeral = StaticSecret::from(*random::<KEY_SIZE>()?);
    seal_with(&ephemeral, recipient, info, plaintext)
}

pub fn open(secret: &[u8], info: &[u8], sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if sealed.len() < SEAL_OVERHEAD {
        return Err(GroupKeyError::Decrypt);
    }
    let secret = StaticSecret::from(array::<KEY_SIZE>(secret)?);
    let recipient = PublicKey::from(&secret).to_bytes();
    let ephemeral = array::<KEY_SIZE>(&sealed[..KEY_SIZE])?;
    let shared = Zeroizing::new(secret.diffie_hellman(&PublicKey::from(ephemeral)).to_bytes());
    let (key, nonce) = seal_keys(&shared, &ephemeral, &recipient, info).map_err(|_| GroupKeyError::Decrypt)?;
    Aes256Gcm::new_from_slice(key.as_ref())
        .map_err(|_| GroupKeyError::Decrypt)?
        .decrypt(Nonce::from_slice(&nonce), Payload { msg: &sealed[KEY_SIZE..], aad: info })
        .map(Zeroizing::new)
        .map_err(|_| GroupKeyError::Decrypt)
}

/// What a sealed group-key copy is bound to: one conversation, one key version, one recipient.
/// `recipient` is the member's user ID, or `audit` for the platform copy; `recipient_version` is
/// the AEK version (or audit key version) the copy was sealed to.
pub fn wrap_info(conversation: &str, version: u64, recipient: &str, recipient_version: u64) -> Result<Vec<u8>> {
    if version == 0 || recipient_version == 0 {
        return Err(GroupKeyError::Invalid);
    }
    context("xim/group-key/v2", &[conversation.as_bytes(), &version.to_be_bytes(), recipient.as_bytes(), &recipient_version.to_be_bytes()])
}

pub fn wrap_group_key(recipient_public: &[u8], info: &[u8], group_key: &[u8]) -> Result<Vec<u8>> {
    if group_key.len() != KEY_SIZE {
        return Err(GroupKeyError::Invalid);
    }
    seal(recipient_public, info, group_key)
}

pub fn unwrap_group_key(secret: &[u8], info: &[u8], wrapped: &[u8]) -> Result<Zeroizing<[u8; KEY_SIZE]>> {
    let opened = open(secret, info, wrapped)?;
    Ok(Zeroizing::new(array(&opened).map_err(|_| GroupKeyError::Decrypt)?))
}

/// Who sent a message where. Bound into the ciphertext and the signature, so a message cannot be
/// replayed into another conversation, under another ID, or as another sender.
pub struct MessageContext<'a> {
    pub conversation: &'a str,
    pub version: u64,
    pub sender: &'a str,
    pub device: &'a str,
    pub message_id: &'a str,
}

impl MessageContext<'_> {
    fn aad(&self) -> Result<Vec<u8>> {
        if self.version == 0 {
            return Err(GroupKeyError::Invalid);
        }
        context("xim/msg/v2", &[self.conversation.as_bytes(), &self.version.to_be_bytes(), self.sender.as_bytes(), self.device.as_bytes(), self.message_id.as_bytes()])
    }
}

fn message_key(group_key: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    let group_key = array::<KEY_SIZE>(group_key)?;
    let mut key = Zeroizing::new([0u8; 32]);
    Hkdf::<Sha256>::new(None, &group_key).expand(b"xim/msg-key/v2", key.as_mut()).map_err(|_| GroupKeyError::Invalid)?;
    Ok(key)
}

fn signed_bytes(aad: &[u8], nonce: &[u8], ciphertext: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(16 + aad.len() + nonce.len() + ciphertext.len());
    out.extend_from_slice(b"xim/msg-sig/v2");
    out.extend_from_slice(&(aad.len() as u32).to_be_bytes());
    out.extend_from_slice(aad);
    out.extend_from_slice(nonce);
    out.extend_from_slice(ciphertext);
    out
}

pub struct EncryptedMessage {
    pub nonce: [u8; NONCE_SIZE],
    pub ciphertext: Vec<u8>,
    pub signature: [u8; SIGNATURE_SIZE],
}

/// `signing_seed` is the sending device's Ed25519 seed (its DSK).
pub fn encrypt_message(group_key: &[u8], context: &MessageContext<'_>, plaintext: &[u8], signing_seed: &[u8]) -> Result<EncryptedMessage> {
    if plaintext.len() > MAX_MESSAGE {
        return Err(GroupKeyError::Invalid);
    }
    let aad = context.aad()?;
    let key = message_key(group_key)?;
    let signer = SigningKey::from_bytes(&Zeroizing::new(array::<32>(signing_seed)?));
    let nonce = *random::<NONCE_SIZE>()?;
    let ciphertext = Aes256Gcm::new_from_slice(key.as_ref())
        .map_err(|_| GroupKeyError::Invalid)?
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: plaintext, aad: &aad })
        .map_err(|_| GroupKeyError::Invalid)?;
    let signature = signer.sign(&signed_bytes(&aad, &nonce, &ciphertext)).to_bytes();
    Ok(EncryptedMessage { nonce, ciphertext, signature })
}

/// The signature is checked before decrypting. `device_public` is the sender device's Ed25519
/// key, taken by the caller from a certificate it has verified for `context.sender`.
pub fn decrypt_message(group_key: &[u8], context: &MessageContext<'_>, nonce: &[u8], ciphertext: &[u8], signature: &[u8], device_public: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if ciphertext.len() > MAX_MESSAGE + TAG_SIZE {
        return Err(GroupKeyError::Invalid);
    }
    let aad = context.aad()?;
    let nonce = array::<NONCE_SIZE>(nonce)?;
    let verifier = VerifyingKey::from_bytes(&array::<32>(device_public)?).map_err(|_| GroupKeyError::Invalid)?;
    let signature = Signature::from_bytes(&array::<SIGNATURE_SIZE>(signature)?);
    verifier.verify(&signed_bytes(&aad, &nonce, ciphertext), &signature).map_err(|_| GroupKeyError::Signature)?;
    let key = message_key(group_key)?;
    Aes256Gcm::new_from_slice(key.as_ref())
        .map_err(|_| GroupKeyError::Decrypt)?
        .decrypt(Nonce::from_slice(&nonce), Payload { msg: ciphertext, aad: &aad })
        .map(Zeroizing::new)
        .map_err(|_| GroupKeyError::Decrypt)
}

/// The media key of one call in a conversation, from the group key current when it started.
pub fn call_key(group_key: &[u8], conversation: &str, version: u64, call: &str) -> Result<Zeroizing<[u8; 32]>> {
    let group_key = array::<KEY_SIZE>(group_key)?;
    let info = context("xim/call/v2", &[conversation.as_bytes(), &version.to_be_bytes(), call.as_bytes()])?;
    let mut key = Zeroizing::new([0u8; 32]);
    Hkdf::<Sha256>::new(None, &group_key).expand(&info, key.as_mut()).map_err(|_| GroupKeyError::Invalid)?;
    Ok(key)
}

#[cfg(test)]
#[path = "group_key_tests.rs"]
mod tests;
