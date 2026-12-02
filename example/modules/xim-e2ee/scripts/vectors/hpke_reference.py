"""Test-only independent RFC 9180 base-mode reference; never used by the app.

X25519/HKDF-SHA256/AES-128-GCM, sequence zero only. Fixed keys are deliberate.
Reference: https://www.rfc-editor.org/rfc/rfc9180.html#appendix-A.1.1
"""
import hashlib
import hmac

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

KEM = b"KEM" + bytes.fromhex("0020")
SUITE = b"HPKE" + bytes.fromhex("002000010001")


def public(private):
    return X25519PrivateKey.from_private_bytes(private).public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw
    )


def extract(salt, data):
    return hmac.digest(salt or bytes(32), data, hashlib.sha256)


def expand(key, info, length):
    output, previous = b"", b""
    for counter in range(1, (length + 31) // 32 + 1):
        previous = hmac.digest(key, previous + info + bytes([counter]), hashlib.sha256)
        output += previous
    return output[:length]


def labeled_extract(suite, salt, label, data):
    return extract(salt, b"HPKE-v1" + suite + label + data)


def labeled_expand(suite, key, label, info, length):
    return expand(key, length.to_bytes(2, "big") + b"HPKE-v1" + suite + label + info, length)


def seal(recipient_public, ephemeral_private, info, aad, plaintext):
    ephemeral = X25519PrivateKey.from_private_bytes(ephemeral_private)
    enc = public(ephemeral_private)
    dh = ephemeral.exchange(X25519PublicKey.from_public_bytes(recipient_public))
    eae = labeled_extract(KEM, b"", b"eae_prk", dh)
    shared = labeled_expand(KEM, eae, b"shared_secret", enc + recipient_public, 32)
    context = (b"\x00" + labeled_extract(SUITE, b"", b"psk_id_hash", b"")
               + labeled_extract(SUITE, b"", b"info_hash", info))
    secret = labeled_extract(SUITE, shared, b"secret", b"")
    key = labeled_expand(SUITE, secret, b"key", context, 16)
    nonce = labeled_expand(SUITE, secret, b"base_nonce", context, 12)
    return enc, AESGCM(key).encrypt(nonce, plaintext, aad), shared, key, nonce


def self_check():
    """Do not produce XIM fixtures unless the published RFC vector agrees."""
    recipient = bytes.fromhex("3948cfe0ad1ddb695d780e59077195da6c56506b027329794ab02bca80815c4d")
    ephemeral = bytes.fromhex("52c4a758a802cd8b936eceea314432798d5baf2d7e9235dc084ab1b9cfa2f736")
    result = seal(recipient, ephemeral, b"Ode on a Grecian Urn", b"Count-0", b"Beauty is truth, truth beauty")
    expected = [
        "37fda3567bdbd628e88668c3c8d7e97d1d1253b6d4ea6d44c150f741f1bf4431",
        "f938558b5d72f1a23810b4be2ab4f84331acc02fc97babc53a52ae8218a355a96d8770ac83d07bea87e13c512a",
        "fe0e18c9f024ce43799ae393c7e8fe8fce9d218875e8227b0187c04e7d2ea1fc",
        "4531685d41d65f03dc48f6b8302c05b0",
        "56d890e5accaaf011cff4b7d",
    ]
    if [part.hex() for part in result] != expected:
        raise RuntimeError("RFC 9180 A.1.1 reference mismatch; no fixture written")
