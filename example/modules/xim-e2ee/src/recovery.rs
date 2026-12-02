use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, OsRng, Payload, rand_core::RngCore},
};
use argon2::{Algorithm, Argon2, Params, Version};
use ed25519_dalek::{Signer, SigningKey};
use zeroize::Zeroizing;

const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const FORMAT_VERSION: u8 = 1;
const SALT_LENGTH: usize = 16;
const NONCE_LENGTH: usize = 12;
const WRAPPED_LENGTH: usize = 1 + SALT_LENGTH + NONCE_LENGTH + 32 + 16;

#[derive(Debug, PartialEq, Eq)]
pub enum RecoveryError {
    InvalidInput,
    RandomnessUnavailable,
    DerivationFailed,
    AuthenticationFailed,
}

pub struct AccountPublicKeys {
    pub amk: [u8; 32],
    pub ssk: [u8; 32],
    pub ssk_signature: [u8; 64],
}

pub struct WrappedAccountKeys {
    pub amk: Vec<u8>,
    pub ssk: Vec<u8>,
    pub backup: Vec<u8>,
}

pub struct DeviceAccountKeys {
    pub signing: SigningKey,
    pub backup: Zeroizing<[u8; 32]>,
}

pub struct AccountBootstrap {
    pub recovery_code: Zeroizing<String>,
    pub public: AccountPublicKeys,
    pub wrapped: WrappedAccountKeys,
    pub device: DeviceAccountKeys,
}

pub(crate) fn random<const N: usize>() -> Result<Zeroizing<[u8; N]>, RecoveryError> {
    let mut bytes = Zeroizing::new([0; N]);
    OsRng
        .try_fill_bytes(bytes.as_mut())
        .map_err(|_| RecoveryError::RandomnessUnavailable)?;
    Ok(bytes)
}

pub(crate) fn new_recovery_code() -> Result<Zeroizing<String>, RecoveryError> {
    let entropy = random::<32>()?;
    let mut code = Zeroizing::new(String::with_capacity(39));
    for (index, byte) in entropy.iter().enumerate() {
        if index != 0 && index % 4 == 0 {
            code.push('-');
        }
        code.push(ALPHABET[usize::from(byte & 31)] as char);
    }
    Ok(code)
}

pub(crate) fn derive_key(code: &str, salt: &[u8]) -> Result<Zeroizing<[u8; 32]>, RecoveryError> {
    let mut normalized = Zeroizing::new([0; 32]);
    let code = code.trim();
    if code.len() != 32 && code.len() != 39 {
        return Err(RecoveryError::InvalidInput);
    }
    let grouped = code.len() == 39;
    let mut index = 0;
    for (position, byte) in code.bytes().enumerate() {
        if grouped && position % 5 == 4 {
            if byte != b'-' {
                return Err(RecoveryError::InvalidInput);
            }
            continue;
        }
        let byte = byte.to_ascii_uppercase();
        if !ALPHABET.contains(&byte) {
            return Err(RecoveryError::InvalidInput);
        }
        normalized[index] = byte;
        index += 1;
    }
    let params =
        Params::new(64 * 1024, 3, 1, Some(32)).map_err(|_| RecoveryError::DerivationFailed)?;
    let mut output = Zeroizing::new([0; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(normalized.as_ref(), salt, output.as_mut())
        .map_err(|_| RecoveryError::DerivationFailed)?;
    Ok(output)
}

#[derive(Clone, Copy)]
enum KeyPurpose {
    Root = 1,
    Signing = 2,
    Backup = 3,
}

fn associated_data(user: &str, purpose: KeyPurpose) -> Result<Vec<u8>, RecoveryError> {
    if user.is_empty() || user.chars().count() > 128 || user.trim() != user {
        return Err(RecoveryError::InvalidInput);
    }
    let mut data = b"xim/account-key\0".to_vec();
    data.extend_from_slice(&[FORMAT_VERSION, purpose as u8]);
    data.extend_from_slice(user.as_bytes());
    Ok(data)
}

fn wrap(
    user: &str,
    purpose: KeyPurpose,
    key: &[u8; 32],
    salt: &[u8; SALT_LENGTH],
    plaintext: &[u8; 32],
) -> Result<Vec<u8>, RecoveryError> {
    let mut aad = associated_data(user, purpose)?;
    aad.extend_from_slice(salt);
    let nonce = random::<NONCE_LENGTH>()?;
    let ciphertext = Aes256Gcm::new(key.into())
        .encrypt(
            Nonce::from_slice(nonce.as_ref()),
            Payload {
                msg: plaintext,
                aad: &aad,
            },
        )
        .map_err(|_| RecoveryError::AuthenticationFailed)?;
    let mut wrapped = Vec::with_capacity(WRAPPED_LENGTH);
    wrapped.push(FORMAT_VERSION);
    wrapped.extend_from_slice(salt);
    wrapped.extend_from_slice(nonce.as_ref());
    wrapped.extend_from_slice(&ciphertext);
    Ok(wrapped)
}

fn wrapped_salt(wrapped: &[u8]) -> Result<&[u8], RecoveryError> {
    if wrapped.len() != WRAPPED_LENGTH || wrapped[0] != FORMAT_VERSION {
        return Err(RecoveryError::InvalidInput);
    }
    Ok(&wrapped[1..1 + SALT_LENGTH])
}

fn unwrap_key(
    user: &str,
    purpose: KeyPurpose,
    wrapped: &[u8],
    key: &[u8; 32],
    salt: &[u8],
) -> Result<Zeroizing<[u8; 32]>, RecoveryError> {
    if wrapped_salt(wrapped)? != salt {
        return Err(RecoveryError::AuthenticationFailed);
    }
    let mut aad = associated_data(user, purpose)?;
    aad.extend_from_slice(salt);
    let nonce_start = 1 + SALT_LENGTH;
    let ciphertext_start = nonce_start + NONCE_LENGTH;
    let plaintext = Zeroizing::new(
        Aes256Gcm::new(key.into())
            .decrypt(
                Nonce::from_slice(&wrapped[nonce_start..ciphertext_start]),
                Payload {
                    msg: &wrapped[ciphertext_start..],
                    aad: &aad,
                },
            )
            .map_err(|_| RecoveryError::AuthenticationFailed)?,
    );
    let mut output = Zeroizing::new([0; 32]);
    output.copy_from_slice(&plaintext);
    Ok(output)
}

pub fn bootstrap_account(user: &str) -> Result<AccountBootstrap, RecoveryError> {
    associated_data(user, KeyPurpose::Root)?;
    let recovery_code = new_recovery_code()?;
    let salt = random::<SALT_LENGTH>()?;
    let recovery_key = derive_key(&recovery_code, salt.as_ref())?;
    let root = random::<32>()?;
    let root_signing = SigningKey::from_bytes(&root);
    let signing_seed = random::<32>()?;
    let signing = SigningKey::from_bytes(&signing_seed);
    let backup = random::<32>()?;
    let ssk = signing.verifying_key().to_bytes();
    let public = AccountPublicKeys {
        amk: root_signing.verifying_key().to_bytes(),
        ssk,
        ssk_signature: root_signing.sign(&ssk).to_bytes(),
    };
    let wrapped = WrappedAccountKeys {
        amk: wrap(user, KeyPurpose::Root, &recovery_key, &salt, &root)?,
        ssk: wrap(user, KeyPurpose::Signing, &backup, &salt, &signing_seed)?,
        backup: wrap(user, KeyPurpose::Backup, &recovery_key, &salt, &backup)?,
    };
    Ok(AccountBootstrap {
        recovery_code,
        public,
        wrapped,
        device: DeviceAccountKeys { signing, backup },
    })
}

pub fn restore_device_account(
    user: &str,
    code: &str,
    public: &AccountPublicKeys,
    wrapped: &WrappedAccountKeys,
) -> Result<DeviceAccountKeys, RecoveryError> {
    crate::certificate::verify_signing_key(&public.amk, &public.ssk, &public.ssk_signature)
        .map_err(|_| RecoveryError::AuthenticationFailed)?;
    let salt = wrapped_salt(&wrapped.backup)?;
    let recovery_key = derive_key(code, salt)?;
    let backup = unwrap_key(
        user,
        KeyPurpose::Backup,
        &wrapped.backup,
        &recovery_key,
        salt,
    )?;
    let signing_salt = wrapped_salt(&wrapped.ssk)?;
    let seed = unwrap_key(
        user,
        KeyPurpose::Signing,
        &wrapped.ssk,
        &backup,
        signing_salt,
    )?;
    let signing = SigningKey::from_bytes(&seed);
    if signing.verifying_key().to_bytes() != public.ssk {
        return Err(RecoveryError::AuthenticationFailed);
    }
    Ok(DeviceAccountKeys { signing, backup })
}

pub struct AccountKeyRotation {
    pub public: AccountPublicKeys,
    pub wrapped: WrappedAccountKeys,
    pub device: DeviceAccountKeys,
}

/// Unlock the root only for this operation. Neither the root nor its recovery key
/// is returned to the device or included in a share for another device.
pub fn rotate_account_keys(
    user: &str,
    code: &str,
    public: &AccountPublicKeys,
    wrapped: &WrappedAccountKeys,
) -> Result<AccountKeyRotation, RecoveryError> {
    let _previous = restore_device_account(user, code, public, wrapped)?;
    let salt = wrapped_salt(&wrapped.amk)?;
    let recovery_key = derive_key(code, salt)?;
    let root = unwrap_key(user, KeyPurpose::Root, &wrapped.amk, &recovery_key, salt)?;
    let root_signing = SigningKey::from_bytes(&root);
    if root_signing.verifying_key().to_bytes() != public.amk {
        return Err(RecoveryError::AuthenticationFailed);
    }
    let salt: &[u8; SALT_LENGTH] = salt.try_into().map_err(|_| RecoveryError::InvalidInput)?;
    let seed = random::<32>()?;
    let signing = SigningKey::from_bytes(&seed);
    let backup = random::<32>()?;
    let ssk = signing.verifying_key().to_bytes();
    Ok(AccountKeyRotation {
        public: AccountPublicKeys {
            amk: public.amk,
            ssk,
            ssk_signature: root_signing.sign(&ssk).to_bytes(),
        },
        wrapped: WrappedAccountKeys {
            amk: wrapped.amk.clone(),
            ssk: wrap(user, KeyPurpose::Signing, &backup, salt, &seed)?,
            backup: wrap(user, KeyPurpose::Backup, &recovery_key, salt, &backup)?,
        },
        device: DeviceAccountKeys { signing, backup },
    })
}

fn rewrap_recovery_code_with_root(
    user: &str,
    old_code: &str,
    public: &AccountPublicKeys,
    wrapped: &mut WrappedAccountKeys,
) -> Result<(Zeroizing<String>, Zeroizing<[u8; 32]>), RecoveryError> {
    let salt = wrapped_salt(&wrapped.amk)?;
    let old_key = derive_key(old_code, salt)?;
    let root = unwrap_key(user, KeyPurpose::Root, &wrapped.amk, &old_key, salt)?;
    if SigningKey::from_bytes(&root).verifying_key().to_bytes() != public.amk {
        return Err(RecoveryError::AuthenticationFailed);
    }
    let backup = unwrap_key(user, KeyPurpose::Backup, &wrapped.backup, &old_key, salt)?;
    let new_code = new_recovery_code()?;
    let new_salt = random::<SALT_LENGTH>()?;
    let new_key = derive_key(&new_code, new_salt.as_ref())?;
    let amk = wrap(user, KeyPurpose::Root, &new_key, &new_salt, &root)?;
    let wrapped_backup = wrap(user, KeyPurpose::Backup, &new_key, &new_salt, &backup)?;
    wrapped.amk = amk;
    wrapped.backup = wrapped_backup;
    Ok((new_code, root))
}

pub fn rewrap_recovery_code(
    user: &str,
    old_code: &str,
    public: &AccountPublicKeys,
    wrapped: &mut WrappedAccountKeys,
) -> Result<Zeroizing<String>, RecoveryError> {
    rewrap_recovery_code_with_root(user, old_code, public, wrapped).map(|(code, _root)| code)
}

pub struct RecoveryCodeUpdate {
    pub code: Zeroizing<String>,
    pub previous_amk: Vec<u8>,
    pub wrapped_amk: Vec<u8>,
    pub wrapped_backup: Vec<u8>,
    pub signature: [u8; 64],
}

pub fn recovery_update_payload(
    user: &str,
    version: i64,
    previous: &[u8],
    amk: &[u8],
    backup: &[u8],
) -> Result<Vec<u8>, RecoveryError> {
    if !crate::certificate::valid_id(user)
        || version < 1
        || [previous, amk, backup]
            .iter()
            .any(|bytes| bytes.len() != WRAPPED_LENGTH)
    {
        return Err(RecoveryError::InvalidInput);
    }
    let mut payload = b"xim/recovery-update/v1\0".to_vec();
    payload.extend_from_slice(&(user.len() as u32).to_be_bytes());
    payload.extend_from_slice(user.as_bytes());
    payload.extend_from_slice(&version.to_be_bytes());
    payload.extend_from_slice(previous);
    payload.extend_from_slice(amk);
    payload.extend_from_slice(backup);
    Ok(payload)
}

pub fn prepare_recovery_update(
    user: &str,
    old_code: &str,
    public: &AccountPublicKeys,
    mut wrapped: WrappedAccountKeys,
    version: i64,
) -> Result<RecoveryCodeUpdate, RecoveryError> {
    if version < 1 {
        return Err(RecoveryError::InvalidInput);
    }
    let previous_amk = wrapped.amk.clone();
    let (code, root) = rewrap_recovery_code_with_root(user, old_code, public, &mut wrapped)?;
    let payload =
        recovery_update_payload(user, version, &previous_amk, &wrapped.amk, &wrapped.backup)?;
    let signature = SigningKey::from_bytes(&root).sign(&payload).to_bytes();
    Ok(RecoveryCodeUpdate {
        code,
        previous_amk,
        wrapped_amk: wrapped.amk,
        wrapped_backup: wrapped.backup,
        signature,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_update_is_root_signed_and_binds_owner_version_and_wrapped_bytes() {
        use sha2::{Digest, Sha256};
        let payload = recovery_update_payload("owner", 2, &[1; 77], &[2; 77], &[3; 77]).unwrap();
        assert_eq!(
            format!("{:x}", Sha256::digest(&payload)),
            "2c269bfb10dd71fd11d096f052018f800267eaad4fa42ca2b35a4c0b4538770b"
        );
        let original = bootstrap_account("owner").unwrap();
        let wrapped_ssk = original.wrapped.ssk.clone();
        let update = prepare_recovery_update(
            "owner",
            &original.recovery_code,
            &original.public,
            original.wrapped,
            2,
        )
        .unwrap();
        let payload = recovery_update_payload(
            "owner",
            2,
            &update.previous_amk,
            &update.wrapped_amk,
            &update.wrapped_backup,
        )
        .unwrap();
        let verifier = ed25519_dalek::VerifyingKey::from_bytes(&original.public.amk).unwrap();
        let signature = ed25519_dalek::Signature::from_bytes(&update.signature);
        verifier.verify_strict(&payload, &signature).unwrap();
        let other = recovery_update_payload(
            "other",
            2,
            &update.previous_amk,
            &update.wrapped_amk,
            &update.wrapped_backup,
        )
        .unwrap();
        assert!(verifier.verify_strict(&other, &signature).is_err());
        let wrapped = WrappedAccountKeys {
            amk: update.wrapped_amk,
            ssk: wrapped_ssk,
            backup: update.wrapped_backup,
        };
        let restored =
            restore_device_account("owner", &update.code, &original.public, &wrapped).unwrap();
        assert_eq!(*restored.backup, *original.device.backup);
        assert!(
            restore_device_account("owner", &original.recovery_code, &original.public, &wrapped)
                .is_err()
        );
    }

    #[test]
    fn recovery_update_supports_unicode_identity_boundaries() {
        use sha2::{Digest, Sha256};

        let user = "🚀".repeat(128);
        let payload = recovery_update_payload(&user, 2, &[1; 77], &[2; 77], &[3; 77]).unwrap();
        assert_eq!(
            format!("{:x}", Sha256::digest(&payload)),
            "e1764ee9e6f52e171bd7465a10107d4a47d51b63ad97b02d790f397b58d5b917"
        );
        for invalid in [
            "".to_owned(),
            "🚀".repeat(129),
            "a".repeat(129),
            " owner".to_owned(),
            "owner ".to_owned(),
            "owner#other".to_owned(),
            "owner:other".to_owned(),
        ] {
            assert_eq!(
                recovery_update_payload(&invalid, 2, &[1; 77], &[2; 77], &[3; 77]),
                Err(RecoveryError::InvalidInput)
            );
        }
        let original = bootstrap_account(&user).unwrap();
        let signing_wrap = original.wrapped.ssk.clone();
        let update = prepare_recovery_update(
            &user,
            &original.recovery_code,
            &original.public,
            original.wrapped,
            2,
        )
        .unwrap();
        let restored = restore_device_account(
            &user,
            &update.code,
            &original.public,
            &WrappedAccountKeys {
                amk: update.wrapped_amk,
                ssk: signing_wrap,
                backup: update.wrapped_backup,
            },
        )
        .unwrap();
        assert_eq!(*restored.backup, *original.device.backup);
        assert_eq!(
            restored.signing.verifying_key(),
            original.device.signing.verifying_key()
        );
    }

    #[test]
    fn recovery_code_matches_independent_argon2id_vector() {
        let code = "abcd-efgh-ijkl-mnop-qrst-uvwx-yz23-4567";
        let expected = [
            0x02, 0x01, 0x8c, 0x41, 0xb3, 0xce, 0xf7, 0x32, 0x1c, 0x05, 0x88, 0xe2, 0xc7, 0xf5,
            0xc6, 0x97, 0xd1, 0xd8, 0x9b, 0x5f, 0xfd, 0x3c, 0x70, 0x76, 0x66, 0xdb, 0x33, 0x5b,
            0x27, 0x54, 0x4a, 0xb1,
        ];
        assert_eq!(*derive_key(code, b"xim-test-salt-01").unwrap(), expected);
        assert_eq!(
            derive_key(
                "abcd:efgh-ijkl-mnop-qrst-uvwx-yz23-4567",
                b"xim-test-salt-01"
            ),
            Err(RecoveryError::InvalidInput)
        );
    }

    #[test]
    fn rewrap_preserves_backup_and_signing_keys_and_rejects_old_code() {
        let user = "recovery-test";
        let AccountBootstrap {
            recovery_code,
            public,
            mut wrapped,
            device,
        } = bootstrap_account(user).unwrap();
        assert!(recovery_code.split('-').all(|part| part.len() == 4));
        assert_eq!(recovery_code.split('-').count(), 8);
        let original_ssk_wrap = wrapped.ssk.clone();
        let new_code = rewrap_recovery_code(user, &recovery_code, &public, &mut wrapped).unwrap();
        assert_eq!(wrapped.ssk, original_ssk_wrap);
        let restored = restore_device_account(user, &new_code, &public, &wrapped).unwrap();
        assert_eq!(
            restored.signing.verifying_key(),
            device.signing.verifying_key()
        );
        assert_eq!(*restored.backup, *device.backup);
        assert!(matches!(
            restore_device_account(user, &recovery_code, &public, &wrapped),
            Err(RecoveryError::AuthenticationFailed)
        ));
        assert!(matches!(
            restore_device_account("different-account", &new_code, &public, &wrapped),
            Err(RecoveryError::AuthenticationFailed)
        ));
    }

    #[test]
    fn rotation_replaces_both_device_secrets_but_preserves_the_recovery_root() {
        let original = bootstrap_account("owner").unwrap();
        let rotated = rotate_account_keys(
            "owner",
            &original.recovery_code,
            &original.public,
            &original.wrapped,
        )
        .unwrap();
        assert_eq!(rotated.public.amk, original.public.amk);
        assert_eq!(rotated.wrapped.amk, original.wrapped.amk);
        assert_ne!(rotated.public.ssk, original.public.ssk);
        assert_ne!(*rotated.device.backup, *original.device.backup);
        let restored = restore_device_account(
            "owner",
            &original.recovery_code,
            &rotated.public,
            &rotated.wrapped,
        )
        .unwrap();
        assert_eq!(*restored.backup, *rotated.device.backup);
        assert_eq!(
            restored.signing.verifying_key(),
            rotated.device.signing.verifying_key()
        );
        assert!(
            restore_device_account(
                "other",
                &original.recovery_code,
                &rotated.public,
                &rotated.wrapped
            )
            .is_err()
        );
        assert!(
            rotate_account_keys(
                "owner",
                "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
                &original.public,
                &original.wrapped
            )
            .is_err()
        );
        let mut corrupted = rotated.wrapped;
        corrupted.ssk = original.wrapped.ssk;
        assert!(
            restore_device_account(
                "owner",
                &original.recovery_code,
                &rotated.public,
                &corrupted
            )
            .is_err()
        );
    }
}
