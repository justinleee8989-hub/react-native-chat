# Independent pairing vectors

These scripts are test-only. No product module imports them. All private keys are intentionally public constants; never copy them into an account or device.

The reference uses Python standard-library HMAC/SHA-256 and `cryptography` X25519, Ed25519 and AES-GCM. It does not import XIM Rust/OpenMLS or call its outputs to construct expected results. HPKE is limited to base mode and sequence zero. Before writing output, `self_check()` requires exact agreement with the encapsulation, shared secret, AEAD key, nonce and ciphertext in [RFC 9180 A.1.1](https://www.rfc-editor.org/rfc/rfc9180.html#appendix-A.1.1). Primitive API: [cryptography X25519](https://cryptography.io/en/latest/hazmat/primitives/asymmetric/x25519/).

**2026-11-27: the reference self-check passed and the ASCII/UTF-8 pairing JSON was generated and source-reviewed.** The isolated reference uses Python 3.12.16 and cryptography 50.0.2. Fixture SHA-256: `483c4c319aa9c9d350f7d80029b4530131bdd9a34309ae785572175b53df5236`. The Rust independent-vector test passed in the 2026-11-27 release suite (`rust-release-core-2.log`). Compiled WASM and mobile verification remain separate, uncompleted gates; host execution does not prove those pass. The Rust test deliberately fails if this reviewed fixture is missing.

To regenerate in an authorized serial validation window:

1. Use a dedicated Python environment with an approved `cryptography` install. Record its exact version, Python version and OpenSSL backend; do not silently install into a shared interpreter.
2. Run from the module root: `python scripts/vectors/pairing.py tests/fixtures/device-pairing-v1.json`. Existing output is refused. For regeneration use a different candidate path and review the byte diff.
3. Review the ASCII and UTF-8 account/device cases, request field order, domain separators, certificate fields, key version and timestamp binding. The signed request bytes and response include fixed HPKE ephemeral material so output is reproducible. Only `cryptographyVersion` may differ with the reference environment.
4. Run the Rust `independent_pairing_vectors_bind_the_canonical_request_and_install_exact_keys` gate, followed by existing native/portable pairing, share and account tests. A mismatch must be investigated; do not regenerate a golden to fit Rust output.
5. Verify the same cases through compiled WASM and mobile bindings, then freeze the reviewed JSON/source/version checksums in the acceptance record. Host Rust alone is not cross-platform evidence.

The existing `tests/fixtures/device-key-share-v1.json`, safety-code digest and recovery Argon2id vector remain unchanged. This addition addresses pairing only; it is not an independent security audit.

## Compiled target check

`qa-vectors` includes the same reviewed JSON at compile time and provides a no-argument fixed-vector verifier. It cannot accept a caller's keys or requests. Ordinary builds omit both this entry and the synthetic private constants. The host unit test invokes the same verifier; a panic/trap is a failure, never a skip.

- Native: `cargo run --release --locked --features qa-vectors --example verify-pairing-vectors`. For Android/iOS simulator, cross-compile that example and execute it on the actual target; retain the printed OS/architecture and binary digest.
- Web: `cargo build --release --locked --target wasm32-unknown-unknown --features qa-vectors`, then use the locked wasm-bindgen CLI with `--target web` into a separate QA directory. In an isolated browser, initialize the compiled module and require `verifyPairingVectors() === 2`. Save the browser version and both asset digests.
- Do not publish QA-feature assets or replace the product asset manifest with them. Full product OPFS scenarios use ordinary builds and remain a separate gate.

These target entry points were added on 2026-11-27; execution results must be recorded separately. Reference environment additionally recorded OpenSSL 4.0.3 (29 Sep 2026) in the isolated Python backend; it is not a product dependency version.
