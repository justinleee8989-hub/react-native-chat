//! Web (wasm) wrappers over keys_api.rs. Failures throw an Error whose message is the fixed tag
//! from KeyError::tag (Invalid, Decrypt, Signature, Random, Recovery, Request, Expired, Response).

use crate::keys_api::{self as api, KeyError};
use wasm_bindgen::prelude::*;

type Reply<T> = Result<T, JsError>;

fn fail(error: KeyError) -> JsError {
    JsError::new(error.tag())
}

#[wasm_bindgen(js_name = keysGenerateKey)]
pub fn generate_key() -> Reply<Vec<u8>> {
    Ok(api::generate_key().map_err(fail)?.to_vec())
}

#[wasm_bindgen(js_name = keysPublicKey)]
pub fn public_key(secret: &[u8]) -> Reply<Vec<u8>> {
    api::public_key(secret).map_err(fail)
}

#[wasm_bindgen(js_name = keysSigningPublic)]
pub fn signing_public(seed: &[u8]) -> Reply<Vec<u8>> {
    api::signing_public(seed).map_err(fail)
}

#[wasm_bindgen(js_name = keysSignSessionApproval)]
pub fn sign_session_approval(signing_seed: &[u8], user: &str, device: &str, token_hash: &[u8]) -> Reply<Vec<u8>> {
    api::sign_session_approval(signing_seed, user, device, token_hash).map_err(fail)
}

#[wasm_bindgen(js_name = keysWrapGroupKey)]
pub fn wrap_group_key(recipient_public: &[u8], conversation: &str, version: u64, recipient: &str, recipient_version: u64, group_key: &[u8]) -> Reply<Vec<u8>> {
    api::wrap_group_key(recipient_public, conversation, version, recipient, recipient_version, group_key).map_err(fail)
}

#[wasm_bindgen(js_name = keysUnwrapGroupKey)]
pub fn unwrap_group_key(secrets: &[u8], conversation: &str, version: u64, user: &str, aek_version: u64, wrapped: &[u8]) -> Reply<Vec<u8>> {
    Ok(api::unwrap_group_key(secrets, conversation, version, user, aek_version, wrapped).map_err(fail)?.to_vec())
}

#[wasm_bindgen(getter_with_clone)]
pub struct WebSealedMessage {
    pub nonce: Vec<u8>,
    pub ciphertext: Vec<u8>,
    pub signature: Vec<u8>,
}

#[allow(clippy::too_many_arguments)]
#[wasm_bindgen(js_name = keysEncryptMessage)]
pub fn encrypt_message(group_key: &[u8], conversation: &str, version: u64, sender: &str, device: &str, message_id: &str, plaintext: &[u8], signing_seed: &[u8]) -> Reply<WebSealedMessage> {
    let sealed = api::encrypt_message(group_key, conversation, version, sender, device, message_id, plaintext, signing_seed).map_err(fail)?;
    Ok(WebSealedMessage { nonce: sealed.nonce, ciphertext: sealed.ciphertext, signature: sealed.signature })
}

#[allow(clippy::too_many_arguments)]
#[wasm_bindgen(js_name = keysDecryptMessage)]
pub fn decrypt_message(group_key: &[u8], conversation: &str, version: u64, sender: &str, device: &str, message_id: &str, nonce: &[u8], ciphertext: &[u8], signature: &[u8], device_public: &[u8]) -> Reply<Vec<u8>> {
    Ok(api::decrypt_message(group_key, conversation, version, sender, device, message_id, nonce, ciphertext, signature, device_public).map_err(fail)?.to_vec())
}

#[wasm_bindgen(js_name = keysCallKey)]
pub fn call_key(group_key: &[u8], conversation: &str, version: u64, call: &str) -> Reply<Vec<u8>> {
    Ok(api::call_key(group_key, conversation, version, call).map_err(fail)?.to_vec())
}

#[wasm_bindgen(getter_with_clone)]
pub struct WebAccountPublic {
    #[wasm_bindgen(js_name = sskPublic)]
    pub ssk_public: Vec<u8>,
    /// AEK versions, oldest first, matching aekPublics.
    #[wasm_bindgen(js_name = aekVersions)]
    pub aek_versions: Vec<u64>,
    /// Each AEK public key (32 bytes) concatenated in version order.
    #[wasm_bindgen(js_name = aekPublics)]
    pub aek_publics: Vec<u8>,
}

#[wasm_bindgen(js_name = keysAccountPublic)]
pub fn account_public(secrets: &[u8]) -> Reply<WebAccountPublic> {
    let public = api::account_public(secrets).map_err(fail)?;
    Ok(WebAccountPublic {
        ssk_public: public.ssk_public,
        aek_versions: public.aeks.iter().map(|(version, _)| *version).collect(),
        aek_publics: public.aeks.into_iter().flat_map(|(_, key)| key).collect(),
    })
}

#[wasm_bindgen(getter_with_clone)]
pub struct WebNewAccount {
    #[wasm_bindgen(js_name = recoveryCode)]
    pub recovery_code: String,
    pub secrets: Vec<u8>,
    pub sealed: Vec<u8>,
}

#[wasm_bindgen(js_name = keysNewAccount)]
pub fn new_account(user: &str, aek_version: u64) -> Reply<WebNewAccount> {
    let account = api::new_account(user, aek_version).map_err(fail)?;
    Ok(WebNewAccount { recovery_code: account.recovery_code.to_string(), secrets: account.secrets.to_vec(), sealed: account.sealed })
}

#[wasm_bindgen(js_name = keysSealSecrets)]
pub fn seal_secrets(user: &str, code: &str, secrets: &[u8]) -> Reply<Vec<u8>> {
    api::seal_secrets(user, code, secrets).map_err(fail)
}

#[wasm_bindgen(js_name = keysOpenSecrets)]
pub fn open_secrets(user: &str, code: &str, sealed: &[u8]) -> Reply<Vec<u8>> {
    Ok(api::open_secrets(user, code, sealed).map_err(fail)?.to_vec())
}

#[wasm_bindgen(js_name = keysRotateAek)]
pub fn rotate_aek(secrets: &[u8]) -> Reply<Vec<u8>> {
    Ok(api::rotate_aek(secrets).map_err(fail)?.to_vec())
}

#[wasm_bindgen(js_name = keysCertifyDevice)]
pub fn certify_device(secrets: &[u8], user: &str, device: &str, dsk_public: &[u8], encryption_public: &[u8], issued_at: i64) -> Reply<Vec<u8>> {
    api::certify_device(secrets, user, device, dsk_public, encryption_public, issued_at).map_err(fail)
}

#[wasm_bindgen(js_name = keysVerifyDevice)]
pub fn verify_device(ssk_public: &[u8], user: &str, device: &str, dsk_public: &[u8], encryption_public: &[u8], issued_at: i64, certificate: &[u8]) -> bool {
    api::verify_device(ssk_public, user, device, dsk_public, encryption_public, issued_at, certificate)
}

#[wasm_bindgen(js_name = keysSignDeviceRevocation)]
pub fn sign_device_revocation(secrets: &[u8], user: &str, device: &str, created_at: i64) -> Reply<Vec<u8>> {
    api::sign_device_revocation(secrets, user, device, created_at).map_err(fail)
}

#[wasm_bindgen(js_name = keysVerifyDeviceRevocation)]
pub fn verify_device_revocation(ssk_public: &[u8], user: &str, device: &str, created_at: i64, signature: &[u8]) -> bool {
    api::verify_device_revocation(ssk_public, user, device, created_at, signature)
}

#[wasm_bindgen(getter_with_clone)]
pub struct WebPairingBegin {
    pub request: String,
    #[wasm_bindgen(js_name = requestId)]
    pub request_id: String,
    #[wasm_bindgen(js_name = expiresAt)]
    pub expires_at: i64,
    #[wasm_bindgen(js_name = pairingSecret)]
    pub pairing_secret: Vec<u8>,
}

#[wasm_bindgen(js_name = keysPairingBegin)]
pub fn pairing_begin(server: &str, user: &str, device: &str, signing_seed: &[u8], now: i64, lifetime: i64) -> Reply<WebPairingBegin> {
    let begun = api::pairing_begin(server, user, device, signing_seed, now, lifetime).map_err(fail)?;
    Ok(WebPairingBegin { request: begun.request, request_id: begun.request_id, expires_at: begun.expires_at, pairing_secret: begun.pairing_secret.to_vec() })
}

#[wasm_bindgen(getter_with_clone)]
pub struct WebPairingSummary {
    pub device: String,
    #[wasm_bindgen(js_name = requestId)]
    pub request_id: String,
    #[wasm_bindgen(js_name = expiresAt)]
    pub expires_at: i64,
}

#[wasm_bindgen(js_name = keysPairingInspect)]
pub fn pairing_inspect(request: &str, server: &str, user: &str, now: i64) -> Reply<WebPairingSummary> {
    let summary = api::pairing_inspect(request, server, user, now).map_err(fail)?;
    Ok(WebPairingSummary { device: summary.device, request_id: summary.request_id, expires_at: summary.expires_at })
}

#[wasm_bindgen(getter_with_clone)]
pub struct WebPairingApproval {
    pub response: Vec<u8>,
    pub device: String,
    #[wasm_bindgen(js_name = requestId)]
    pub request_id: String,
}

#[allow(clippy::too_many_arguments)]
#[wasm_bindgen(js_name = keysPairingApprove)]
pub fn pairing_approve(request: &str, server: &str, user: &str, own_device: &str, secrets: &[u8], recovery_code: &str, now: i64) -> Reply<WebPairingApproval> {
    let approval = api::pairing_approve(request, server, user, own_device, secrets, recovery_code, now).map_err(fail)?;
    Ok(WebPairingApproval { response: approval.response, device: approval.device, request_id: approval.request_id })
}

#[wasm_bindgen(getter_with_clone)]
pub struct WebPairingFinish {
    pub secrets: Vec<u8>,
    #[wasm_bindgen(js_name = recoveryCode)]
    pub recovery_code: String,
    pub certificate: Vec<u8>,
    #[wasm_bindgen(js_name = issuedAt)]
    pub issued_at: i64,
}

#[wasm_bindgen(js_name = keysPairingFinish)]
pub fn pairing_finish(request: &str, server: &str, user: &str, pairing_secret: &[u8], response: &[u8], now: i64) -> Reply<WebPairingFinish> {
    let finished = api::pairing_finish(request, server, user, pairing_secret, response, now).map_err(fail)?;
    Ok(WebPairingFinish { secrets: finished.secrets.to_vec(), recovery_code: finished.recovery_code.to_string(), certificate: finished.certificate, issued_at: finished.issued_at })
}

#[wasm_bindgen(js_name = keysSignAek)]
pub fn sign_aek(secrets: &[u8], user: &str) -> Reply<Vec<u8>> {
    api::sign_aek(secrets, user).map_err(fail)
}

#[wasm_bindgen(js_name = keysVerifyAek)]
pub fn verify_aek(ssk_public: &[u8], user: &str, version: u64, aek_public: &[u8], signature: &[u8]) -> bool {
    api::verify_aek(ssk_public, user, version, aek_public, signature)
}
