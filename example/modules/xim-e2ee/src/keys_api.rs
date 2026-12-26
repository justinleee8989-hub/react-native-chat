//! The one call surface the apps use for group-key encryption, shared by the wasm (web_keys.rs)
//! and native (bindings_keys.rs) bindings so both platforms run the same checks.
//!
//! Account secrets cross this boundary only in their encoded form (account_secrets.rs); errors are
//! a fixed tag naming what failed, never the data.

use crate::account_secrets::{self, AccountSecrets};
use crate::certificate::{DeviceCertificateFields, sign_revocation, sign_session_approval as sign_approval, verify_revocation};
use crate::group_key::{self, GroupKeyError, MessageContext};
use crate::pairing::{self, PairingError};
use crate::recovery::RecoveryError;
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use zeroize::Zeroizing;

#[derive(Debug, Eq, PartialEq, Clone, Copy)]
pub enum KeyError {
    Invalid,
    Decrypt,
    Signature,
    Random,
    Recovery,
    Request,
    Expired,
    Response,
}

impl KeyError {
    pub fn tag(self) -> &'static str {
        match self {
            Self::Invalid => "Invalid",
            Self::Decrypt => "Decrypt",
            Self::Signature => "Signature",
            Self::Random => "Random",
            Self::Recovery => "Recovery",
            Self::Request => "Request",
            Self::Expired => "Expired",
            Self::Response => "Response",
        }
    }
}

impl From<GroupKeyError> for KeyError {
    fn from(error: GroupKeyError) -> Self {
        match error {
            GroupKeyError::Invalid => Self::Invalid,
            GroupKeyError::Decrypt => Self::Decrypt,
            GroupKeyError::Signature => Self::Signature,
            GroupKeyError::Random => Self::Random,
        }
    }
}

impl From<RecoveryError> for KeyError {
    fn from(error: RecoveryError) -> Self {
        match error {
            RecoveryError::RandomnessUnavailable => Self::Random,
            RecoveryError::InvalidInput => Self::Invalid,
            _ => Self::Recovery,
        }
    }
}

impl From<PairingError> for KeyError {
    fn from(error: PairingError) -> Self {
        match error {
            PairingError::Request => Self::Request,
            PairingError::Expired => Self::Expired,
            PairingError::Response => Self::Response,
            PairingError::Random => Self::Random,
        }
    }
}

pub type Result<T> = std::result::Result<T, KeyError>;

fn secrets(encoded: &[u8]) -> Result<AccountSecrets> {
    AccountSecrets::decode(encoded).map_err(|_| KeyError::Invalid)
}

fn seed(bytes: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    Ok(Zeroizing::new(bytes.try_into().map_err(|_| KeyError::Invalid)?))
}

pub fn generate_key() -> Result<Zeroizing<Vec<u8>>> {
    Ok(Zeroizing::new(group_key::generate_key()?.to_vec()))
}

/// X25519 public key of an AEK or one-time secret.
pub fn public_key(secret: &[u8]) -> Result<Vec<u8>> {
    Ok(group_key::public_key(secret)?.to_vec())
}

/// Ed25519 public key of a device signing seed.
pub fn signing_public(seed_bytes: &[u8]) -> Result<Vec<u8>> {
    let seed = seed(seed_bytes)?;
    Ok(SigningKey::from_bytes(&seed).verifying_key().to_bytes().to_vec())
}

pub fn wrap_group_key(recipient_public: &[u8], conversation: &str, version: u64, recipient: &str, recipient_version: u64, group_key_bytes: &[u8]) -> Result<Vec<u8>> {
    let info = group_key::wrap_info(conversation, version, recipient, recipient_version)?;
    Ok(group_key::wrap_group_key(recipient_public, &info, group_key_bytes)?)
}

/// Open a copy sealed to this account, with the AEK version it was sealed to.
pub fn unwrap_group_key(account_secrets: &[u8], conversation: &str, version: u64, user: &str, aek_version: u64, wrapped: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let secrets = secrets(account_secrets)?;
    let (_, aek) = secrets.aeks.iter().find(|(v, _)| *v == aek_version).ok_or(KeyError::Decrypt)?;
    let info = group_key::wrap_info(conversation, version, user, aek_version)?;
    Ok(Zeroizing::new(group_key::unwrap_group_key(aek.as_ref(), &info, wrapped)?.to_vec()))
}

pub struct SealedMessage {
    pub nonce: Vec<u8>,
    pub ciphertext: Vec<u8>,
    pub signature: Vec<u8>,
}

#[allow(clippy::too_many_arguments)]
pub fn encrypt_message(group_key_bytes: &[u8], conversation: &str, version: u64, sender: &str, device: &str, message_id: &str, plaintext: &[u8], signing_seed: &[u8]) -> Result<SealedMessage> {
    let context = MessageContext { conversation, version, sender, device, message_id };
    let sealed = group_key::encrypt_message(group_key_bytes, &context, plaintext, signing_seed)?;
    Ok(SealedMessage { nonce: sealed.nonce.to_vec(), ciphertext: sealed.ciphertext, signature: sealed.signature.to_vec() })
}

#[allow(clippy::too_many_arguments)]
pub fn decrypt_message(group_key_bytes: &[u8], conversation: &str, version: u64, sender: &str, device: &str, message_id: &str, nonce: &[u8], ciphertext: &[u8], signature: &[u8], device_public: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let context = MessageContext { conversation, version, sender, device, message_id };
    Ok(group_key::decrypt_message(group_key_bytes, &context, nonce, ciphertext, signature, device_public)?)
}

pub fn call_key(group_key_bytes: &[u8], conversation: &str, version: u64, call: &str) -> Result<Zeroizing<Vec<u8>>> {
    Ok(Zeroizing::new(group_key::call_key(group_key_bytes, conversation, version, call)?.to_vec()))
}

pub struct AccountPublic {
    pub ssk_public: Vec<u8>,
    /// (version, X25519 public), oldest first.
    pub aeks: Vec<(u64, Vec<u8>)>,
}

pub fn account_public(account_secrets: &[u8]) -> Result<AccountPublic> {
    let secrets = secrets(account_secrets)?;
    let aeks = secrets.aeks.iter().map(|(version, secret)| Ok((*version, group_key::public_key(secret.as_ref())?.to_vec()))).collect::<Result<_>>()?;
    Ok(AccountPublic { ssk_public: secrets.ssk_public().to_vec(), aeks })
}

fn aek_statement(user: &str, version: u64, public: &[u8]) -> Result<Vec<u8>> {
    if user.is_empty() || user.len() > 256 || version == 0 || public.len() != 32 {
        return Err(KeyError::Invalid);
    }
    let mut out = b"xim/aek/v2\0".to_vec();
    out.extend_from_slice(&(user.len() as u32).to_be_bytes());
    out.extend_from_slice(user.as_bytes());
    out.extend_from_slice(&version.to_be_bytes());
    out.extend_from_slice(public);
    Ok(out)
}

/// The account signing key vouches for the current AEK public key, so members and the server can
/// tell it came from one of the account's devices.
pub fn sign_aek(account_secrets: &[u8], user: &str) -> Result<Vec<u8>> {
    let secrets = secrets(account_secrets)?;
    let (version, aek) = secrets.current_aek().ok_or(KeyError::Invalid)?;
    let statement = aek_statement(user, *version, &group_key::public_key(aek.as_ref())?)?;
    Ok(SigningKey::from_bytes(&secrets.ssk_seed).sign(&statement).to_bytes().to_vec())
}

pub fn verify_aek(ssk_public: &[u8], user: &str, version: u64, aek_public: &[u8], signature: &[u8]) -> bool {
    let (Ok(statement), Ok(ssk), Ok(signature)) = (aek_statement(user, version, aek_public), <[u8; 32]>::try_from(ssk_public), <[u8; 64]>::try_from(signature)) else {
        return false;
    };
    VerifyingKey::from_bytes(&ssk).is_ok_and(|key| key.verify_strict(&statement, &Signature::from_bytes(&signature)).is_ok())
}

pub struct NewAccount {
    pub recovery_code: Zeroizing<String>,
    pub secrets: Zeroizing<Vec<u8>>,
    pub sealed: Vec<u8>,
}

pub fn new_account(user: &str, aek_version: u64) -> Result<NewAccount> {
    let account = account_secrets::new_account(user, aek_version)?;
    Ok(NewAccount { secrets: account.secrets.encode()?, recovery_code: account.recovery_code, sealed: account.sealed })
}

pub fn seal_secrets(user: &str, code: &str, account_secrets: &[u8]) -> Result<Vec<u8>> {
    Ok(account_secrets::seal_secrets(user, code, &secrets(account_secrets)?)?)
}

pub fn open_secrets(user: &str, code: &str, sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    Ok(account_secrets::open_secrets(user, code, sealed)?.encode()?)
}

/// Add the next AEK version; returns the new encoded secrets.
pub fn rotate_aek(account_secrets: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let mut secrets = secrets(account_secrets)?;
    secrets.rotate_aek()?;
    Ok(secrets.encode()?)
}

pub fn certify_device(account_secrets: &[u8], user: &str, device: &str, dsk_public: &[u8], encryption_public: &[u8], issued_at: i64) -> Result<Vec<u8>> {
    let secrets = secrets(account_secrets)?;
    let (dsk_public, encryption_public) = (dsk_public.try_into().map_err(|_| KeyError::Invalid)?, encryption_public.try_into().map_err(|_| KeyError::Invalid)?);
    DeviceCertificateFields { user_id: user, device_id: device, dsk_public: &dsk_public, encryption_public: &encryption_public, issued_at }
        .sign(&SigningKey::from_bytes(&secrets.ssk_seed))
        .map_err(|_| KeyError::Invalid)
}

pub fn verify_device(ssk_public: &[u8], user: &str, device: &str, dsk_public: &[u8], encryption_public: &[u8], issued_at: i64, certificate: &[u8]) -> bool {
    let (Ok(ssk), Ok(dsk), Ok(encryption)) = (<[u8; 32]>::try_from(ssk_public), <[u8; 32]>::try_from(dsk_public), <[u8; 32]>::try_from(encryption_public)) else {
        return false;
    };
    DeviceCertificateFields { user_id: user, device_id: device, dsk_public: &dsk, encryption_public: &encryption, issued_at }.verify(&ssk, certificate).is_ok()
}

pub fn sign_device_revocation(account_secrets: &[u8], user: &str, device: &str, created_at: i64) -> Result<Vec<u8>> {
    let secrets = secrets(account_secrets)?;
    Ok(sign_revocation(&SigningKey::from_bytes(&secrets.ssk_seed), user, device, created_at).map_err(|_| KeyError::Invalid)?.to_vec())
}

/// Approves this device's pending sign-in: signs it, named by its chat token's SHA-256, with the DSK.
pub fn sign_session_approval(signing_seed: &[u8], user: &str, device: &str, token_hash: &[u8]) -> Result<Vec<u8>> {
    let seed = seed(signing_seed)?;
    let hash = <[u8; 32]>::try_from(token_hash).map_err(|_| KeyError::Invalid)?;
    Ok(sign_approval(&SigningKey::from_bytes(&seed), user, device, &hash).map_err(|_| KeyError::Invalid)?.to_vec())
}

pub fn verify_device_revocation(ssk_public: &[u8], user: &str, device: &str, created_at: i64, signature: &[u8]) -> bool {
    <[u8; 32]>::try_from(ssk_public).is_ok_and(|ssk| verify_revocation(&ssk, user, device, created_at, signature).is_ok())
}

pub struct PairingBegin {
    pub request: String,
    pub request_id: String,
    pub expires_at: i64,
    pub pairing_secret: Zeroizing<Vec<u8>>,
}

pub fn pairing_begin(server: &str, user: &str, device: &str, signing_seed: &[u8], now: i64, lifetime: i64) -> Result<PairingBegin> {
    let pending = pairing::begin(server, user, device, signing_seed, now, lifetime)?;
    Ok(PairingBegin { request: pending.request, request_id: pending.request_id, expires_at: pending.expires_at, pairing_secret: Zeroizing::new(pending.pairing_secret.to_vec()) })
}

pub struct PairingSummary {
    pub device: String,
    pub request_id: String,
    pub expires_at: i64,
}

/// What a request asks for, after verifying it belongs to this server and account.
pub fn pairing_inspect(request: &str, server: &str, user: &str, now: i64) -> Result<PairingSummary> {
    let parsed = pairing::parse(request, server, user, now)?;
    Ok(PairingSummary { request_id: parsed.request_id_hex(), device: parsed.device, expires_at: parsed.expires_at })
}

pub struct PairingApproval {
    pub response: Vec<u8>,
    pub device: String,
    pub request_id: String,
}

#[allow(clippy::too_many_arguments)]
pub fn pairing_approve(request: &str, server: &str, user: &str, own_device: &str, account_secrets: &[u8], recovery_code: &str, now: i64) -> Result<PairingApproval> {
    let parsed = pairing::parse(request, server, user, now)?;
    let approval = pairing::approve(&parsed, own_device, &secrets(account_secrets)?, recovery_code, now)?;
    Ok(PairingApproval { response: approval.response, device: approval.device, request_id: approval.request_id })
}

pub struct PairingFinish {
    pub secrets: Zeroizing<Vec<u8>>,
    pub recovery_code: Zeroizing<String>,
    pub certificate: Vec<u8>,
    pub issued_at: i64,
}

pub fn pairing_finish(request: &str, server: &str, user: &str, pairing_secret: &[u8], response: &[u8], now: i64) -> Result<PairingFinish> {
    let parsed = pairing::parse(request, server, user, now)?;
    let finished = pairing::finish(&parsed, pairing_secret, response)?;
    Ok(PairingFinish { secrets: finished.secrets.encode()?, recovery_code: finished.recovery_code, certificate: finished.certificate, issued_at: finished.issued_at })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_accounts_exchange_a_group_key_and_a_message() {
        let alice = new_account("alice", 1).unwrap();
        let bob = new_account("bob", 1).unwrap();
        let bob_public = account_public(&bob.secrets).unwrap();
        let group_key = generate_key().unwrap();
        let wrapped = wrap_group_key(&bob_public.aeks[0].1, "sg_team", 1, "bob", 1, &group_key).unwrap();
        let opened = unwrap_group_key(&bob.secrets, "sg_team", 1, "bob", 1, &wrapped).unwrap();
        assert_eq!(*opened, *group_key);
        assert_eq!(unwrap_group_key(&alice.secrets, "sg_team", 1, "bob", 1, &wrapped).err(), Some(KeyError::Decrypt));
        assert_eq!(unwrap_group_key(&bob.secrets, "sg_team", 1, "bob", 2, &wrapped).err(), Some(KeyError::Decrypt));

        let device = generate_key().unwrap();
        let sent = encrypt_message(&group_key, "sg_team", 1, "alice", "xd_a", "m1", b"hi", &device).unwrap();
        let read = decrypt_message(&opened, "sg_team", 1, "alice", "xd_a", "m1", &sent.nonce, &sent.ciphertext, &sent.signature, &signing_public(&device).unwrap()).unwrap();
        assert_eq!(&**read, b"hi");
    }

    #[test]
    fn a_rotated_account_still_opens_copies_sealed_to_its_older_key() {
        let account = new_account("alice", 1).unwrap();
        let first = account_public(&account.secrets).unwrap().aeks[0].1.clone();
        let group_key = generate_key().unwrap();
        let old_copy = wrap_group_key(&first, "sg_team", 1, "alice", 1, &group_key).unwrap();
        let rotated = rotate_aek(&account.secrets).unwrap();
        let public = account_public(&rotated).unwrap();
        assert_eq!(public.aeks.iter().map(|(v, _)| *v).collect::<Vec<_>>(), vec![1, 2]);
        assert_eq!(*unwrap_group_key(&rotated, "sg_team", 1, "alice", 1, &old_copy).unwrap(), *group_key);
        let resealed = seal_secrets("alice", &account.recovery_code, &rotated).unwrap();
        assert_eq!(*open_secrets("alice", &account.recovery_code, &resealed).unwrap(), *rotated);
    }

    #[test]
    fn certificates_and_revocations_verify_against_the_account_signing_key() {
        let account = new_account("alice", 1).unwrap();
        let ssk = account_public(&account.secrets).unwrap().ssk_public;
        let dsk = signing_public(&generate_key().unwrap()).unwrap();
        let encryption = public_key(&generate_key().unwrap()).unwrap();
        let certificate = certify_device(&account.secrets, "alice", "xd_pc", &dsk, &encryption, 1000).unwrap();
        assert!(verify_device(&ssk, "alice", "xd_pc", &dsk, &encryption, 1000, &certificate));
        assert!(!verify_device(&ssk, "alice", "xd_other", &dsk, &encryption, 1000, &certificate));
        let revocation = sign_device_revocation(&account.secrets, "alice", "xd_pc", 2000).unwrap();
        assert!(verify_device_revocation(&ssk, "alice", "xd_pc", 2000, &revocation));
        assert!(!verify_device_revocation(&ssk, "alice", "xd_pc", 2001, &revocation));
    }

    #[test]
    fn the_aek_statement_matches_the_server_vector() {
        let secrets = AccountSecrets { ssk_seed: Zeroizing::new([0x55; 32]), aeks: vec![(3, Zeroizing::new([0x66; 32]))] };
        let encoded = secrets.encode().unwrap();
        let public = account_public(&encoded).unwrap();
        let signature = sign_aek(&encoded, "alice").unwrap();
        assert!(verify_aek(&public.ssk_public, "alice", 3, &public.aeks[0].1, &signature));
        assert!(!verify_aek(&public.ssk_public, "bob", 3, &public.aeks[0].1, &signature));
        assert!(!verify_aek(&public.ssk_public, "alice", 4, &public.aeks[0].1, &signature));
        let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        // Shared with the chat server's Go test (internal/rpc/chat/e2ee_seal_test.go).
        assert_eq!(hex(&public.ssk_public), "c6822637c7d310ec57627be00ba259d253749f4aaf644470cffbe53a35f73242");
        assert_eq!(hex(&public.aeks[0].1), "219e4d800da968d2a5fcb009c784f4746c7138edb9ee4844b739e830b05cf424");
        assert_eq!(hex(&signature), "b502fac597b0d2ec72b686a94728e48d2f6a9c3c9ea7c15cce55c2e22a25d1e976b6f177990c072f178761fd4d641c344f98e00a75c15ca023519b7045ad3303");
    }

    #[test]
    fn pairing_through_the_api() {
        let account = new_account("alice", 1).unwrap();
        let dsk = generate_key().unwrap();
        let now = 1_800_000_000_000;
        let begun = pairing_begin("https://chat.test", "alice", "xd_pc", &dsk, now, 60_000).unwrap();
        let summary = pairing_inspect(&begun.request, "https://chat.test", "alice", now).unwrap();
        assert_eq!((summary.device.as_str(), summary.request_id.as_str()), ("xd_pc", begun.request_id.as_str()));
        let approval = pairing_approve(&begun.request, "https://chat.test", "alice", "xd_phone", &account.secrets, &account.recovery_code, now).unwrap();
        let finished = pairing_finish(&begun.request, "https://chat.test", "alice", &begun.pairing_secret, &approval.response, now).unwrap();
        assert_eq!(*finished.secrets, *account.secrets);
        let ssk = account_public(&finished.secrets).unwrap().ssk_public;
        let encryption = pairing::parse(&begun.request, "https://chat.test", "alice", now).unwrap().pairing_public;
        assert!(verify_device(&ssk, "alice", "xd_pc", &signing_public(&dsk).unwrap(), &encryption, finished.issued_at, &finished.certificate));
    }
}
