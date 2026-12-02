"""Generate public TEST-ONLY pairing fixtures, without calling XIM/Rust code.

Run only in the authorized serial validation window. Never overwrite a golden.
All private bytes below are public fixture material, not real account secrets.
"""
import argparse
import json
from pathlib import Path

import cryptography
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from hpke_reference import public, seal, self_check

DOMAIN = b"xim/device-pairing/v1\x00"


def signing_public(key):
    return key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def field(value):
    encoded = value.encode("utf-8")
    return len(encoded).to_bytes(2, "big") + encoded


def fixture(user, device):
    server, now, version = "https://pairing.example.test", 1700000000000, 2
    amk = Ed25519PrivateKey.from_private_bytes(bytes([7]) * 32)
    ssk_seed, backup = bytes([8]) * 32, bytes([6]) * 32
    ssk = Ed25519PrivateKey.from_private_bytes(ssk_seed)
    dsk = Ed25519PrivateKey.from_private_bytes(bytes([11]) * 32)
    ephemeral, encryption = bytes([12]) * 32, bytes([13]) * 32
    amk_pub, ssk_pub, dsk_pub = map(signing_public, [amk, ssk, dsk])
    ssk_sig, encryption_pub = amk.sign(ssk_pub), public(encryption)
    # Field order is part of the signed canonical JSON, matching protocol v1.
    request = dict(version=1, server=server, user=user, device=device,
                   nonce=list(bytes([14]) * 32), ephemeral=list(public(ephemeral)),
                   dsk=list(dsk_pub), encryption=list(encryption_pub), expires=now + 300000)
    request_tbs = DOMAIN + encode(request)
    signed = encode(dict(request=request, signature=list(dsk.sign(request_tbs))))
    cert_body = (b"xim/device-cert/v1\x00" + field(user) + field(device)
                 + dsk_pub + encryption_pub + now.to_bytes(8, "big"))
    certificate = cert_body + ssk.sign(cert_body)
    aad = DOMAIN + signed + amk_pub + ssk_pub + ssk_sig + version.to_bytes(8, "big")
    plaintext = now.to_bytes(8, "big") + ssk_seed + backup + certificate
    enc, ciphertext, *_ = seal(public(ephemeral), bytes([15]) * 32, DOMAIN, aad, plaintext)
    return dict(user=user, device=device, server=server, now=now, version=version,
                request=signed.hex(), requestTbs=request_tbs.hex(),
                response=(version.to_bytes(8, "big") + enc + ciphertext).hex(),
                ephemeralPrivate=ephemeral.hex(), encryptionPrivate=encryption.hex(),
                encryptionPublic=encryption_pub.hex(), dskPublic=dsk_pub.hex(),
                amkPublic=amk_pub.hex(), sskPublic=ssk_pub.hex(), sskSignature=ssk_sig.hex(),
                sskSeed=ssk_seed.hex(), backupKey=backup.hex(), certificate=certificate.hex())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new JSON output path; existing files are refused")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("output exists; write a separate candidate and review its diff")
    self_check()
    cases = [fixture("fixture-owner", "new-phone"), fixture("测试账号", "新手机")]
    value = dict(schema=1, notice="TEST ONLY: public fixed private keys; never use for real accounts",
                 source="RFC 9180 A.1.1-checked Python reference, independent of XIM Rust",
                 cryptographyVersion=cryptography.__version__, cases=cases)
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(value, output, ensure_ascii=False, indent=2)
        output.write("\n")
    print("Wrote public pairing fixtures; Rust/Worker verification is still required")


if __name__ == "__main__":
    main()
