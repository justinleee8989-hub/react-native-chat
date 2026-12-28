//! Native (uniffi) wrappers over keys_api.rs, the same surface as web_keys.rs.

use crate::keys_api::{self as api, KeyError};

#[derive(Debug, uniffi::Error)]
pub enum KeyFailure {
    Invalid,
    Decrypt,
    Signature,
    Random,
    Recovery,
    Request,
    Expired,
    Response,
}

impl std::fmt::Display for KeyFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{self:?}")
    }
}

impl std::error::Error for KeyFailure {}

impl From<KeyError> for KeyFailure {
    fn from(error: KeyError) -> Self {
        match error {
            KeyError::Invalid => Self::Invalid,
            KeyError::Decrypt => Self::Decrypt,
            KeyError::Signature => Self::Signature,
            KeyError::Random => Self::Random,
            KeyError::Recovery => Self::Recovery,
            KeyError::Request => Self::Request,
            KeyError::Expired => Self::Expired,
            KeyError::Response => Self::Response,
        }
    }
}

type Reply<T> = Result<T, KeyFailure>;

#[uniffi::export]
pub fn keys_generate_key() -> Reply<Vec<u8>> {
    Ok(api::generate_key()?.to_vec())
}

#[uniffi::export]
pub fn keys_public_key(secret: Vec<u8>) -> Reply<Vec<u8>> {
    Ok(api::public_key(&secret)?)
}

#[uniffi::export]
pub fn keys_signing_public(seed: Vec<u8>) -> Reply<Vec<u8>> {
    Ok(api::signing_public(&seed)?)
}

#[uniffi::export]
pub fn keys_sign_session_approval(signing_seed: Vec<u8>, user: String, device: String, token_hash: Vec<u8>) -> Reply<Vec<u8>> {
    Ok(api::sign_session_approval(&signing_seed, &user, &device, &token_hash)?)
}

#[uniffi::export]
pub fn keys_wrap_group_key(recipient_public: Vec<u8>, conversation: String, version: u64, recipient: String, recipient_version: u64, group_key: Vec<u8>) -> Reply<Vec<u8>> {
    Ok(api::wrap_group_key(&recipient_public, &conversation, version, &recipient, recipient_version, &group_key)?)
}

#[uniffi::export]
pub fn keys_unwrap_group_key(secrets: Vec<u8>, conversation: String, version: u64, user: String, aek_version: u64, wrapped: Vec<u8>) -> Reply<Vec<u8>> {
    Ok(api::unwrap_group_key(&secrets, &conversation, version, &user, aek_version, &wrapped)?.to_vec())
}

#[derive(uniffi::Record)]
pub struct KeysMessageContext {
    pub conversation: String,
    pub version: u64,
    pub sender: String,
    pub device: String,
    pub message_id: String,
}

#[derive(uniffi::Record)]
pub struct KeysSealedMessage {
    pub nonce: Vec<u8>,
    pub ciphertext: Vec<u8>,
    pub signature: Vec<u8>,
}

#[uniffi::export]
pub fn keys_encrypt_message(group_key: Vec<u8>, context: KeysMessageContext, plaintext: Vec<u8>, signing_seed: Vec<u8>) -> Reply<KeysSealedMessage> {
    let c = &context;
    let sealed = api::encrypt_message(&group_key, &c.conversation, c.version, &c.sender, &c.device, &c.message_id, &plaintext, &signing_seed)?;
    Ok(KeysSealedMessage { nonce: sealed.nonce, ciphertext: sealed.ciphertext, signature: sealed.signature })
}

#[uniffi::export]
pub fn keys_decrypt_message(group_key: Vec<u8>, context: KeysMessageContext, sealed: KeysSealedMessage, device_public: Vec<u8>) -> Reply<Vec<u8>> {
    let c = &context;
    Ok(api::decrypt_message(&group_key, &c.conversation, c.version, &c.sender, &c.device, &c.message_id, &sealed.nonce, &sealed.ciphertext, &sealed.signature, &device_public)?.to_vec())
}

#[uniffi::export]
pub fn keys_call_key(group_key: Vec<u8>, conversation: String, version: u64, call: String) -> Reply<Vec<u8>> {
    Ok(api::call_key(&group_key, &conversation, version, &call)?.to_vec())
}

#[derive(uniffi::Record)]
pub struct KeysAek {
    pub version: u64,
    pub public_key: Vec<u8>,
}

#[derive(uniffi::Record)]
pub struct KeysAccountPublic {
    pub ssk_public: Vec<u8>,
    pub aeks: Vec<KeysAek>,
}

#[uniffi::export]
pub fn keys_account_public(secrets: Vec<u8>) -> Reply<KeysAccountPublic> {
    let public = api::account_public(&secrets)?;
    Ok(KeysAccountPublic { ssk_public: public.ssk_public, aeks: public.aeks.into_iter().map(|(version, public_key)| KeysAek { version, public_key }).collect() })
}

#[derive(uniffi::Record)]
pub struct KeysNewAccount {
    pub recovery_code: String,
    pub secrets: Vec<u8>,
    pub sealed: Vec<u8>,
}

#[uniffi::export]
pub fn keys_new_account(user: String, aek_version: u64) -> Reply<KeysNewAccount> {
    let account = api::new_account(&user, aek_version)?;
    Ok(KeysNewAccount { recovery_code: account.recovery_code.to_string(), secrets: account.secrets.to_vec(), sealed: account.sealed })
}

#[uniffi::export]
pub fn keys_seal_secrets(user: String, code: String, secrets: Vec<u8>) -> Reply<Vec<u8>> {
    Ok(api::seal_secrets(&user, &code, &secrets)?)
}

#[uniffi::export]
pub fn keys_open_secrets(user: String, code: String, sealed: Vec<u8>) -> Reply<Vec<u8>> {
    Ok(api::open_secrets(&user, &code, &sealed)?.to_vec())
}

#[uniffi::export]
pub fn keys_rotate_aek(secrets: Vec<u8>) -> Reply<Vec<u8>> {
    Ok(api::rotate_aek(&secrets)?.to_vec())
}

#[derive(uniffi::Record)]
pub struct KeysDevice {
    pub user: String,
    pub device: String,
    pub dsk_public: Vec<u8>,
    pub encryption_public: Vec<u8>,
    pub issued_at: i64,
}

#[uniffi::export]
pub fn keys_certify_device(secrets: Vec<u8>, device: KeysDevice) -> Reply<Vec<u8>> {
    Ok(api::certify_device(&secrets, &device.user, &device.device, &device.dsk_public, &device.encryption_public, device.issued_at)?)
}

#[uniffi::export]
pub fn keys_verify_device(ssk_public: Vec<u8>, device: KeysDevice, certificate: Vec<u8>) -> bool {
    api::verify_device(&ssk_public, &device.user, &device.device, &device.dsk_public, &device.encryption_public, device.issued_at, &certificate)
}

#[uniffi::export]
pub fn keys_sign_device_revocation(secrets: Vec<u8>, user: String, device: String, created_at: i64) -> Reply<Vec<u8>> {
    Ok(api::sign_device_revocation(&secrets, &user, &device, created_at)?)
}

#[uniffi::export]
pub fn keys_verify_device_revocation(ssk_public: Vec<u8>, user: String, device: String, created_at: i64, signature: Vec<u8>) -> bool {
    api::verify_device_revocation(&ssk_public, &user, &device, created_at, &signature)
}

#[derive(uniffi::Record)]
pub struct KeysPairingScope {
    pub server: String,
    pub user: String,
    pub now: i64,
}

#[derive(uniffi::Record)]
pub struct KeysPairingBegin {
    pub request: String,
    pub request_id: String,
    pub expires_at: i64,
    pub pairing_secret: Vec<u8>,
}

#[uniffi::export]
pub fn keys_pairing_begin(scope: KeysPairingScope, device: String, signing_seed: Vec<u8>, lifetime: i64) -> Reply<KeysPairingBegin> {
    let begun = api::pairing_begin(&scope.server, &scope.user, &device, &signing_seed, scope.now, lifetime)?;
    Ok(KeysPairingBegin { request: begun.request, request_id: begun.request_id, expires_at: begun.expires_at, pairing_secret: begun.pairing_secret.to_vec() })
}

#[derive(uniffi::Record)]
pub struct KeysPairingSummary {
    pub device: String,
    pub request_id: String,
    pub expires_at: i64,
}

#[uniffi::export]
pub fn keys_pairing_inspect(scope: KeysPairingScope, request: String) -> Reply<KeysPairingSummary> {
    let summary = api::pairing_inspect(&request, &scope.server, &scope.user, scope.now)?;
    Ok(KeysPairingSummary { device: summary.device, request_id: summary.request_id, expires_at: summary.expires_at })
}

#[derive(uniffi::Record)]
pub struct KeysPairingApproval {
    pub response: Vec<u8>,
    pub device: String,
    pub request_id: String,
}

#[uniffi::export]
pub fn keys_pairing_approve(scope: KeysPairingScope, request: String, own_device: String, secrets: Vec<u8>, recovery_code: String) -> Reply<KeysPairingApproval> {
    let approval = api::pairing_approve(&request, &scope.server, &scope.user, &own_device, &secrets, &recovery_code, scope.now)?;
    Ok(KeysPairingApproval { response: approval.response, device: approval.device, request_id: approval.request_id })
}

#[derive(uniffi::Record)]
pub struct KeysPairingFinish {
    pub secrets: Vec<u8>,
    pub recovery_code: String,
    pub certificate: Vec<u8>,
    pub issued_at: i64,
}

#[uniffi::export]
pub fn keys_pairing_finish(scope: KeysPairingScope, request: String, pairing_secret: Vec<u8>, response: Vec<u8>) -> Reply<KeysPairingFinish> {
    let finished = api::pairing_finish(&request, &scope.server, &scope.user, &pairing_secret, &response, scope.now)?;
    Ok(KeysPairingFinish { secrets: finished.secrets.to_vec(), recovery_code: finished.recovery_code.to_string(), certificate: finished.certificate, issued_at: finished.issued_at })
}

#[uniffi::export]
pub fn keys_sign_aek(secrets: Vec<u8>, user: String) -> Reply<Vec<u8>> {
    Ok(api::sign_aek(&secrets, &user)?)
}

#[uniffi::export]
pub fn keys_verify_aek(ssk_public: Vec<u8>, user: String, version: u64, aek_public: Vec<u8>, signature: Vec<u8>) -> bool {
    api::verify_aek(&ssk_public, &user, version, &aek_public, &signature)
}
