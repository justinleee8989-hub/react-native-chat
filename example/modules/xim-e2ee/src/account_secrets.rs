//! The account secrets every approved device holds (group-key design §2): the account signing key
//! (SSK, certifies devices) and each version of the account encryption key (AEK, opens group keys).
//! The recovery code seals them for the server so a user with no device left can get them back.
//!
//! Sealed form: version(1) ‖ salt(16) ‖ nonce(12) ‖ AES-256-GCM(Argon2id(code, salt), secrets),
//! with the user ID and salt as associated data. Secrets: SSK seed(32) ‖ count(u16) ‖
//! count × (AEK version(u64) ‖ AEK secret(32)), versions strictly increasing.

use crate::recovery::{RecoveryError, derive_key, new_recovery_code, random};
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use ed25519_dalek::SigningKey;
use zeroize::Zeroizing;

const FORMAT: u8 = 2;
const SALT: usize = 16;
const NONCE: usize = 12;
/// Plenty for years of revocations; bounds the sealed size.
pub const MAX_AEK_VERSIONS: usize = 1024;

pub struct AccountSecrets {
    pub ssk_seed: Zeroizing<[u8; 32]>,
    /// (version, secret), oldest first; the last one is current.
    pub aeks: Vec<(u64, Zeroizing<[u8; 32]>)>,
}

impl AccountSecrets {
    pub fn ssk_public(&self) -> [u8; 32] {
        SigningKey::from_bytes(&self.ssk_seed).verifying_key().to_bytes()
    }

    pub fn current_aek(&self) -> Option<&(u64, Zeroizing<[u8; 32]>)> {
        self.aeks.last()
    }

    fn check(&self) -> Result<(), RecoveryError> {
        if self.aeks.is_empty() || self.aeks.len() > MAX_AEK_VERSIONS || self.aeks[0].0 == 0 || self.aeks.windows(2).any(|pair| pair[0].0 >= pair[1].0) {
            return Err(RecoveryError::InvalidInput);
        }
        Ok(())
    }

    pub fn encode(&self) -> Result<Zeroizing<Vec<u8>>, RecoveryError> {
        self.check()?;
        let mut out = Zeroizing::new(Vec::with_capacity(34 + self.aeks.len() * 40));
        out.extend_from_slice(self.ssk_seed.as_ref());
        out.extend_from_slice(&(self.aeks.len() as u16).to_be_bytes());
        for (version, secret) in &self.aeks {
            out.extend_from_slice(&version.to_be_bytes());
            out.extend_from_slice(secret.as_ref());
        }
        Ok(out)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, RecoveryError> {
        if bytes.len() < 34 {
            return Err(RecoveryError::InvalidInput);
        }
        let count = usize::from(u16::from_be_bytes([bytes[32], bytes[33]]));
        if bytes.len() != 34 + count * 40 {
            return Err(RecoveryError::InvalidInput);
        }
        let mut ssk_seed = Zeroizing::new([0u8; 32]);
        ssk_seed.copy_from_slice(&bytes[..32]);
        let aeks = bytes[34..]
            .as_chunks::<40>()
            .0
            .iter()
            .map(|chunk| {
                let mut secret = Zeroizing::new([0u8; 32]);
                secret.copy_from_slice(&chunk[8..]);
                (u64::from_be_bytes(chunk[..8].try_into().expect("8 bytes")), secret)
            })
            .collect();
        let secrets = Self { ssk_seed, aeks };
        secrets.check()?;
        Ok(secrets)
    }

    /// A new AEK version after a device is revoked; the old versions stay for older group keys.
    pub fn rotate_aek(&mut self) -> Result<u64, RecoveryError> {
        let next = self.current_aek().map_or(1, |(version, _)| version + 1);
        if self.aeks.len() >= MAX_AEK_VERSIONS {
            return Err(RecoveryError::InvalidInput);
        }
        self.aeks.push((next, random::<32>()?));
        Ok(next)
    }
}

fn aad(user: &str, salt: &[u8]) -> Result<Vec<u8>, RecoveryError> {
    if user.is_empty() || user.chars().count() > 128 || user.trim() != user {
        return Err(RecoveryError::InvalidInput);
    }
    let mut aad = b"xim/account-secrets/v2\0".to_vec();
    aad.extend_from_slice(&(user.len() as u16).to_be_bytes());
    aad.extend_from_slice(user.as_bytes());
    aad.extend_from_slice(salt);
    Ok(aad)
}

/// Seal the secrets with the recovery code (Argon2id, about a second on a phone).
pub fn seal_secrets(user: &str, code: &str, secrets: &AccountSecrets) -> Result<Vec<u8>, RecoveryError> {
    let salt = random::<SALT>()?;
    let key = derive_key(code, salt.as_ref())?;
    let nonce = random::<NONCE>()?;
    let plaintext = secrets.encode()?;
    let sealed = Aes256Gcm::new(key.as_ref().into())
        .encrypt(Nonce::from_slice(nonce.as_ref()), Payload { msg: &plaintext, aad: &aad(user, salt.as_ref())? })
        .map_err(|_| RecoveryError::AuthenticationFailed)?;
    let mut out = Vec::with_capacity(1 + SALT + NONCE + sealed.len());
    out.push(FORMAT);
    out.extend_from_slice(salt.as_ref());
    out.extend_from_slice(nonce.as_ref());
    out.extend_from_slice(&sealed);
    Ok(out)
}

pub fn open_secrets(user: &str, code: &str, sealed: &[u8]) -> Result<AccountSecrets, RecoveryError> {
    if sealed.len() < 1 + SALT + NONCE + 16 || sealed[0] != FORMAT {
        return Err(RecoveryError::InvalidInput);
    }
    let salt = &sealed[1..1 + SALT];
    let nonce = &sealed[1 + SALT..1 + SALT + NONCE];
    let key = derive_key(code, salt)?;
    let plaintext = Zeroizing::new(
        Aes256Gcm::new(key.as_ref().into())
            .decrypt(Nonce::from_slice(nonce), Payload { msg: &sealed[1 + SALT + NONCE..], aad: &aad(user, salt)? })
            .map_err(|_| RecoveryError::AuthenticationFailed)?,
    );
    AccountSecrets::decode(&plaintext)
}

pub struct NewAccount {
    pub recovery_code: Zeroizing<String>,
    pub secrets: AccountSecrets,
    pub sealed: Vec<u8>,
}

/// New account keys: a new SSK, one AEK at `aek_version` and a new recovery code. The first device
/// of an account uses version 1; an account reset continues after the replaced account's current
/// version, so copies sealed to the old keys are recognisably stale.
pub fn new_account(user: &str, aek_version: u64) -> Result<NewAccount, RecoveryError> {
    if aek_version == 0 {
        return Err(RecoveryError::InvalidInput);
    }
    let recovery_code = new_recovery_code()?;
    let secrets = AccountSecrets { ssk_seed: random::<32>()?, aeks: vec![(aek_version, random::<32>()?)] };
    let sealed = seal_secrets(user, &recovery_code, &secrets)?;
    Ok(NewAccount { recovery_code, secrets, sealed })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_recovery_code_reopens_every_secret_and_nothing_else_does() {
        let mut account = new_account("alice", 1).unwrap();
        account.secrets.rotate_aek().unwrap();
        let sealed = seal_secrets("alice", &account.recovery_code, &account.secrets).unwrap();
        let opened = open_secrets("alice", &account.recovery_code, &sealed).unwrap();
        assert_eq!(*opened.ssk_seed, *account.secrets.ssk_seed);
        assert_eq!(opened.aeks.iter().map(|(v, _)| *v).collect::<Vec<_>>(), vec![1, 2]);
        assert_eq!(*opened.aeks[1].1, *account.secrets.aeks[1].1);
        assert_eq!(open_secrets("bob", &account.recovery_code, &sealed).err(), Some(RecoveryError::AuthenticationFailed));
        let other = new_account("alice", 1).unwrap();
        assert_eq!(open_secrets("alice", &other.recovery_code, &sealed).err(), Some(RecoveryError::AuthenticationFailed));
        let mut tampered = sealed.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert!(open_secrets("alice", &account.recovery_code, &tampered).is_err());
    }

    #[test]
    fn a_reset_account_starts_after_the_replaced_version() {
        let mut account = new_account("alice", 4).unwrap();
        assert_eq!(account.secrets.current_aek().unwrap().0, 4);
        assert_eq!(account.secrets.rotate_aek().unwrap(), 5);
        assert_eq!(new_account("alice", 0).err().map(|_| ()), Some(()));
    }

    #[test]
    fn encoded_secrets_must_have_increasing_versions() {
        let secrets = AccountSecrets { ssk_seed: Zeroizing::new([1; 32]), aeks: vec![(2, Zeroizing::new([2; 32])), (2, Zeroizing::new([3; 32]))] };
        assert_eq!(secrets.encode().err(), Some(RecoveryError::InvalidInput));
        let empty = AccountSecrets { ssk_seed: Zeroizing::new([1; 32]), aeks: vec![] };
        assert_eq!(empty.encode().err(), Some(RecoveryError::InvalidInput));
        assert!(AccountSecrets::decode(&[0u8; 35]).is_err());
    }
}
