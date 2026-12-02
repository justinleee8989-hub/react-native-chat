use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};

pub const XIM_DEVICE_CERT_EXTENSION: u16 = 0xf501;

const DEVICE_DOMAIN: &[u8] = b"xim/device-cert/v1\0";
const REVOCATION_DOMAIN: &[u8] = b"xim/device-revoke/v1\0";

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CertificateError {
    InvalidIdentity,
    InvalidTimestamp,
    InvalidSignature,
}

pub struct DeviceCertificateFields<'a> {
    pub user_id: &'a str,
    pub device_id: &'a str,
    pub dsk_public: &'a [u8; 32],
    pub encryption_public: &'a [u8; 32],
    pub issued_at: i64,
}

pub(crate) fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().count() <= 128 && id.trim() == id && !id.contains(['#', ':'])
}

fn identity_fields(domain: &[u8], user: &str, device: &str) -> Result<Vec<u8>, CertificateError> {
    if !valid_id(user) || !valid_id(device) {
        return Err(CertificateError::InvalidIdentity);
    }
    let mut output = Vec::with_capacity(domain.len() + user.len() + device.len() + 76);
    output.extend_from_slice(domain);
    for id in [user, device] {
        output.extend_from_slice(&(id.len() as u16).to_be_bytes());
        output.extend_from_slice(id.as_bytes());
    }
    Ok(output)
}

impl DeviceCertificateFields<'_> {
    fn body(&self) -> Result<Vec<u8>, CertificateError> {
        if self.issued_at <= 0 {
            return Err(CertificateError::InvalidTimestamp);
        }
        let mut body = identity_fields(DEVICE_DOMAIN, self.user_id, self.device_id)?;
        body.extend_from_slice(self.dsk_public);
        body.extend_from_slice(self.encryption_public);
        body.extend_from_slice(&self.issued_at.to_be_bytes());
        Ok(body)
    }

    pub fn sign(&self, ssk: &SigningKey) -> Result<Vec<u8>, CertificateError> {
        let mut body = self.body()?;
        body.extend_from_slice(&ssk.sign(&body).to_bytes());
        Ok(body)
    }

    pub fn verify(
        &self,
        ssk_public: &[u8; 32],
        certificate: &[u8],
    ) -> Result<(), CertificateError> {
        let body = self.body()?;
        if certificate.len() != body.len() + Signature::BYTE_SIZE || !certificate.starts_with(&body)
        {
            return Err(CertificateError::InvalidSignature);
        }
        verify(ssk_public, &body, &certificate[body.len()..])
    }
}

fn revocation_body(user: &str, device: &str, created_at: i64) -> Result<Vec<u8>, CertificateError> {
    if created_at <= 0 {
        return Err(CertificateError::InvalidTimestamp);
    }
    let mut body = identity_fields(REVOCATION_DOMAIN, user, device)?;
    body.extend_from_slice(&created_at.to_be_bytes());
    Ok(body)
}

pub fn sign_revocation(
    ssk: &SigningKey,
    user: &str,
    device: &str,
    created_at: i64,
) -> Result<[u8; 64], CertificateError> {
    Ok(ssk
        .sign(&revocation_body(user, device, created_at)?)
        .to_bytes())
}

pub fn verify_revocation(
    ssk_public: &[u8; 32],
    user: &str,
    device: &str,
    created_at: i64,
    signature: &[u8],
) -> Result<(), CertificateError> {
    verify(
        ssk_public,
        &revocation_body(user, device, created_at)?,
        signature,
    )
}

pub fn verify_signing_key(
    account_public: &[u8; 32],
    ssk_public: &[u8; 32],
    ssk_signature: &[u8],
) -> Result<(), CertificateError> {
    verify(account_public, ssk_public, ssk_signature)
}

fn verify(public: &[u8; 32], body: &[u8], signature: &[u8]) -> Result<(), CertificateError> {
    let key = VerifyingKey::from_bytes(public).map_err(|_| CertificateError::InvalidSignature)?;
    let signature =
        Signature::from_slice(signature).map_err(|_| CertificateError::InvalidSignature)?;
    key.verify_strict(body, &signature)
        .map_err(|_| CertificateError::InvalidSignature)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn device_certificate_and_revocation_bind_fields_to_the_current_ssk() {
        let key = SigningKey::from_bytes(&[9; 32]);
        let public = key.verifying_key().to_bytes();
        let mut fields = DeviceCertificateFields {
            user_id: "用户",
            device_id: "device",
            dsk_public: &[1; 32],
            encryption_public: &[2; 32],
            issued_at: 1767225600000,
        };
        let certificate = fields.sign(&key).unwrap();
        assert_eq!(
            format!("{:x}", Sha256::digest(&certificate)),
            "2e4e157f6c9a34953d6920f918a529fc93db36972c4d25d53f88db156a1d0e8d"
        );
        assert_eq!(fields.verify(&public, &certificate), Ok(()));
        let revocation =
            sign_revocation(&key, fields.user_id, fields.device_id, fields.issued_at).unwrap();
        assert_eq!(
            verify_revocation(
                &public,
                fields.user_id,
                fields.device_id,
                fields.issued_at,
                &revocation
            ),
            Ok(())
        );
        assert_eq!(
            verify_revocation(
                &public,
                fields.user_id,
                fields.device_id,
                fields.issued_at + 1,
                &revocation
            ),
            Err(CertificateError::InvalidSignature)
        );
        assert_eq!(
            verify_revocation(
                &public,
                fields.user_id,
                fields.device_id,
                fields.issued_at,
                &certificate[certificate.len() - 64..]
            ),
            Err(CertificateError::InvalidSignature)
        );
        fields.device_id = "other";
        assert_eq!(
            fields.verify(&public, &certificate),
            Err(CertificateError::InvalidSignature)
        );
    }
}
