//! Approving a new device from a trusted one (group-key design §6.2).
//!
//! The new device makes a signed request with a one-time X25519 key. The approving device checks
//! it, certifies the new device with the account signing key and seals the account secrets and
//! recovery code to that one-time key. Only the new device can open the response, and only for
//! that request. The check-code handshake around it (pairing-signal.ts) is unchanged.
//!
//! Request (base64url, no padding): "xim-pair-v2." ‖ fields length-prefixed ‖ DSK signature.

use crate::account_secrets::AccountSecrets;
use crate::certificate::{DeviceCertificateFields, valid_id};
use crate::group_key::{self, GroupKeyError};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use zeroize::Zeroizing;

const PREFIX: &str = "xim-pair-v2.";
const MAX_REQUEST: usize = 2048;
/// Requests live at most this long (milliseconds).
pub const MAX_LIFETIME: i64 = 10 * 60 * 1000;
const CLOCK_SKEW: i64 = 5 * 60 * 1000;
const MAX_RECOVERY_CODE: usize = 64;

#[derive(Debug, Eq, PartialEq, Clone, Copy)]
pub enum PairingError {
    /// The request is malformed, for another server or account, or is the approver itself.
    Request,
    /// The request is outside its lifetime.
    Expired,
    /// The response does not open for this request.
    Response,
    Random,
}

impl From<GroupKeyError> for PairingError {
    fn from(error: GroupKeyError) -> Self {
        match error {
            GroupKeyError::Random => Self::Random,
            _ => Self::Response,
        }
    }
}

pub struct PairingRequest {
    pub server: String,
    pub user: String,
    pub device: String,
    pub dsk_public: [u8; 32],
    pub pairing_public: [u8; 32],
    pub request_id: [u8; 32],
    pub issued_at: i64,
    pub expires_at: i64,
}

fn put(out: &mut Vec<u8>, field: &[u8]) {
    out.extend_from_slice(&(field.len() as u16).to_be_bytes());
    out.extend_from_slice(field);
}

fn take<'a>(input: &mut &'a [u8]) -> Result<&'a [u8], PairingError> {
    if input.len() < 2 {
        return Err(PairingError::Request);
    }
    let length = usize::from(u16::from_be_bytes([input[0], input[1]]));
    if input.len() < 2 + length {
        return Err(PairingError::Request);
    }
    let (field, rest) = input[2..].split_at(length);
    *input = rest;
    Ok(field)
}

impl PairingRequest {
    fn body(&self) -> Vec<u8> {
        let mut out = b"xim/pair-request/v2\0".to_vec();
        for field in [self.server.as_bytes(), self.user.as_bytes(), self.device.as_bytes(), &self.dsk_public, &self.pairing_public, &self.request_id, &self.issued_at.to_be_bytes(), &self.expires_at.to_be_bytes()] {
            put(&mut out, field);
        }
        out
    }

    fn response_info(&self) -> Vec<u8> {
        let mut info = b"xim/pair-response/v2\0".to_vec();
        put(&mut info, &self.request_id);
        put(&mut info, self.user.as_bytes());
        put(&mut info, self.device.as_bytes());
        info
    }

    pub fn request_id_hex(&self) -> String {
        self.request_id.iter().map(|b| format!("{b:02x}")).collect()
    }
}

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn encode64(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        for index in 0..chunk.len() + 1 {
            out.push(BASE64[((n >> (18 - 6 * index)) & 63) as usize] as char);
        }
    }
    out
}

fn decode64(text: &str) -> Result<Vec<u8>, PairingError> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut buffer = 0u32;
    let mut bits = 0;
    for byte in text.bytes() {
        let value = BASE64.iter().position(|c| *c == byte).ok_or(PairingError::Request)? as u32;
        buffer = (buffer << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    if text.len() % 4 == 1 || (bits > 0 && buffer & ((1 << bits) - 1) != 0) {
        return Err(PairingError::Request);
    }
    Ok(out)
}

pub struct PendingPairing {
    pub request: String,
    pub request_id: String,
    pub expires_at: i64,
    /// Kept by the new device (in memory) until the response arrives.
    pub pairing_secret: Zeroizing<[u8; 32]>,
}

/// The new device's request. `dsk_seed` is its own device signing key.
pub fn begin(server: &str, user: &str, device: &str, dsk_seed: &[u8], now: i64, lifetime: i64) -> Result<PendingPairing, PairingError> {
    if server.is_empty() || server.len() > 256 || !valid_id(user) || !valid_id(device) || now <= 0 || lifetime <= 0 || lifetime > MAX_LIFETIME {
        return Err(PairingError::Request);
    }
    let signer = SigningKey::from_bytes(&Zeroizing::new(<[u8; 32]>::try_from(dsk_seed).map_err(|_| PairingError::Request)?));
    let pairing_secret = group_key::generate_key().map_err(|_| PairingError::Random)?;
    let mut request_id = [0u8; 32];
    getrandom::getrandom(&mut request_id).map_err(|_| PairingError::Random)?;
    let request = PairingRequest {
        server: server.to_owned(), user: user.to_owned(), device: device.to_owned(),
        dsk_public: signer.verifying_key().to_bytes(),
        pairing_public: group_key::public_key(pairing_secret.as_ref()).map_err(|_| PairingError::Request)?,
        request_id, issued_at: now, expires_at: now + lifetime,
    };
    let mut signed = request.body();
    let signature = signer.sign(&signed).to_bytes();
    signed.extend_from_slice(&signature);
    Ok(PendingPairing { request: format!("{PREFIX}{}", encode64(&signed[20..])), request_id: request.request_id_hex(), expires_at: request.expires_at, pairing_secret })
}

/// Parse and verify a request against the server and account it must belong to.
pub fn parse(text: &str, server: &str, user: &str, now: i64) -> Result<PairingRequest, PairingError> {
    let encoded = text.trim().strip_prefix(PREFIX).ok_or(PairingError::Request)?;
    if encoded.len() > MAX_REQUEST {
        return Err(PairingError::Request);
    }
    let decoded = decode64(encoded)?;
    if decoded.len() < 64 {
        return Err(PairingError::Request);
    }
    let (fields, signature) = decoded.split_at(decoded.len() - 64);
    let mut input = fields;
    let text_field = |bytes: &[u8]| std::str::from_utf8(bytes).map(str::to_owned).map_err(|_| PairingError::Request);
    let server_field = text_field(take(&mut input)?)?;
    let user_field = text_field(take(&mut input)?)?;
    let device_field = text_field(take(&mut input)?)?;
    let key = |bytes: &[u8]| <[u8; 32]>::try_from(bytes).map_err(|_| PairingError::Request);
    let dsk_public = key(take(&mut input)?)?;
    let pairing_public = key(take(&mut input)?)?;
    let request_id = key(take(&mut input)?)?;
    let time = |bytes: &[u8]| <[u8; 8]>::try_from(bytes).map(i64::from_be_bytes).map_err(|_| PairingError::Request);
    let issued_at = time(take(&mut input)?)?;
    let expires_at = time(take(&mut input)?)?;
    if !input.is_empty() {
        return Err(PairingError::Request);
    }
    let request = PairingRequest { server: server_field, user: user_field, device: device_field, dsk_public, pairing_public, request_id, issued_at, expires_at };
    if request.server != server || request.user != user || !valid_id(&request.device) {
        return Err(PairingError::Request);
    }
    let verifier = VerifyingKey::from_bytes(&request.dsk_public).map_err(|_| PairingError::Request)?;
    verifier.verify(&request.body(), &Signature::from_bytes(&<[u8; 64]>::try_from(signature).map_err(|_| PairingError::Request)?)).map_err(|_| PairingError::Request)?;
    if request.expires_at <= request.issued_at || request.expires_at - request.issued_at > MAX_LIFETIME {
        return Err(PairingError::Request);
    }
    if now >= request.expires_at || request.issued_at > now + CLOCK_SKEW {
        return Err(PairingError::Expired);
    }
    Ok(request)
}

pub struct Approval {
    pub response: Vec<u8>,
    pub device: String,
    pub request_id: String,
}

/// On the trusted device: certify the new device and seal the account secrets and recovery code
/// to its one-time key.
pub fn approve(request: &PairingRequest, own_device: &str, secrets: &AccountSecrets, recovery_code: &str, now: i64) -> Result<Approval, PairingError> {
    if request.device == own_device || recovery_code.len() > MAX_RECOVERY_CODE {
        return Err(PairingError::Request);
    }
    let ssk = SigningKey::from_bytes(&secrets.ssk_seed);
    let certificate = DeviceCertificateFields { user_id: &request.user, device_id: &request.device, dsk_public: &request.dsk_public, encryption_public: &request.pairing_public, issued_at: now }
        .sign(&ssk)
        .map_err(|_| PairingError::Request)?;
    let encoded = secrets.encode().map_err(|_| PairingError::Request)?;
    let mut payload = Zeroizing::new(Vec::with_capacity(certificate.len() + encoded.len() + recovery_code.len() + 14));
    put(&mut payload, &certificate);
    payload.extend_from_slice(&now.to_be_bytes());
    put(&mut payload, &encoded);
    put(&mut payload, recovery_code.as_bytes());
    let response = group_key::seal(&request.pairing_public, &request.response_info(), &payload)?;
    Ok(Approval { response, device: request.device.clone(), request_id: request.request_id_hex() })
}

pub struct Finished {
    pub secrets: AccountSecrets,
    pub recovery_code: Zeroizing<String>,
    pub certificate: Vec<u8>,
    pub issued_at: i64,
}

/// On the new device: open the response with the one-time key kept since `begin`, and check the
/// certificate it carries against the account signing key it also carries.
pub fn finish(request: &PairingRequest, pairing_secret: &[u8], response: &[u8]) -> Result<Finished, PairingError> {
    let payload = group_key::open(pairing_secret, &request.response_info(), response)?;
    let mut input: &[u8] = &payload;
    let certificate = take(&mut input).map_err(|_| PairingError::Response)?.to_vec();
    if input.len() < 8 {
        return Err(PairingError::Response);
    }
    let issued_at = i64::from_be_bytes(input[..8].try_into().expect("8 bytes"));
    input = &input[8..];
    let secrets = AccountSecrets::decode(take(&mut input).map_err(|_| PairingError::Response)?).map_err(|_| PairingError::Response)?;
    let code = std::str::from_utf8(take(&mut input).map_err(|_| PairingError::Response)?).map_err(|_| PairingError::Response)?;
    if !input.is_empty() || code.len() > MAX_RECOVERY_CODE {
        return Err(PairingError::Response);
    }
    DeviceCertificateFields { user_id: &request.user, device_id: &request.device, dsk_public: &request.dsk_public, encryption_public: &request.pairing_public, issued_at }
        .verify(&secrets.ssk_public(), &certificate)
        .map_err(|_| PairingError::Response)?;
    Ok(Finished { secrets, recovery_code: Zeroizing::new(code.to_owned()), certificate, issued_at })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account_secrets::new_account;

    const NOW: i64 = 1_800_000_000_000;

    #[test]
    fn an_approved_device_receives_the_secrets_and_a_valid_certificate() {
        let account = new_account("alice", 1).unwrap();
        let dsk = group_key::generate_key().unwrap();
        let pending = begin("https://chat.test", "alice", "xd_pc", dsk.as_ref(), NOW, 60_000).unwrap();
        let request = parse(&pending.request, "https://chat.test", "alice", NOW + 1000).unwrap();
        assert_eq!(request.request_id_hex(), pending.request_id);
        let approval = approve(&request, "xd_phone", &account.secrets, &account.recovery_code, NOW + 2000).unwrap();
        assert_eq!(approval.device, "xd_pc");
        let finished = finish(&request, pending.pairing_secret.as_ref(), &approval.response).unwrap();
        assert_eq!(*finished.secrets.ssk_seed, *account.secrets.ssk_seed);
        assert_eq!(*finished.recovery_code, *account.recovery_code);
        assert_eq!(finished.issued_at, NOW + 2000);

        // Another request's one-time key cannot open it.
        let other = begin("https://chat.test", "alice", "xd_pc", dsk.as_ref(), NOW, 60_000).unwrap();
        let other_request = parse(&other.request, "https://chat.test", "alice", NOW).unwrap();
        assert_eq!(finish(&other_request, other.pairing_secret.as_ref(), &approval.response).err(), Some(PairingError::Response));
    }

    #[test]
    fn requests_for_another_server_account_or_time_are_refused() {
        let dsk = group_key::generate_key().unwrap();
        let pending = begin("https://chat.test", "alice", "xd_pc", dsk.as_ref(), NOW, 60_000).unwrap();
        assert_eq!(parse(&pending.request, "https://evil.test", "alice", NOW).err(), Some(PairingError::Request));
        assert_eq!(parse(&pending.request, "https://chat.test", "bob", NOW).err(), Some(PairingError::Request));
        assert_eq!(parse(&pending.request, "https://chat.test", "alice", NOW + 60_000).err(), Some(PairingError::Expired));
        assert_eq!(parse(&pending.request, "https://chat.test", "alice", NOW - CLOCK_SKEW - 1).err(), Some(PairingError::Expired));
        let mut tampered = pending.request.clone().into_bytes();
        let index = tampered.len() - 10;
        tampered[index] = if tampered[index] == b'A' { b'B' } else { b'A' };
        assert_eq!(parse(std::str::from_utf8(&tampered).unwrap(), "https://chat.test", "alice", NOW).err(), Some(PairingError::Request));
        let account = new_account("alice", 1).unwrap();
        let request = parse(&pending.request, "https://chat.test", "alice", NOW).unwrap();
        assert_eq!(approve(&request, "xd_pc", &account.secrets, &account.recovery_code, NOW).err(), Some(PairingError::Request));
    }

    #[test]
    fn base64_round_trips() {
        for length in 0..40 {
            let bytes: Vec<u8> = (0..length as u8).map(|b| b.wrapping_mul(37)).collect();
            assert_eq!(decode64(&encode64(&bytes)).unwrap(), bytes);
        }
    }
}
