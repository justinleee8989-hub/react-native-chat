use super::*;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn context_for<'a>(message_id: &'a str) -> MessageContext<'a> {
    MessageContext { conversation: "sg_team", version: 3, sender: "alice", device: "xd_phone", message_id }
}

#[test]
fn a_group_key_sealed_to_an_account_opens_only_with_that_account_and_context() {
    let account = generate_key().unwrap();
    let other = generate_key().unwrap();
    let public = public_key(account.as_ref()).unwrap();
    let group_key = generate_key().unwrap();
    let info = wrap_info("sg_team", 2, "alice", 1).unwrap();
    let wrapped = wrap_group_key(&public, &info, group_key.as_ref()).unwrap();
    assert_eq!(wrapped.len(), KEY_SIZE + SEAL_OVERHEAD);
    assert_eq!(*unwrap_group_key(account.as_ref(), &info, &wrapped).unwrap(), *group_key);
    assert_eq!(unwrap_group_key(other.as_ref(), &info, &wrapped).unwrap_err(), GroupKeyError::Decrypt);
    for moved in [
        wrap_info("sg_other", 2, "alice", 1).unwrap(),
        wrap_info("sg_team", 3, "alice", 1).unwrap(),
        wrap_info("sg_team", 2, "bob", 1).unwrap(),
        wrap_info("sg_team", 2, "alice", 2).unwrap(),
    ] {
        assert_eq!(unwrap_group_key(account.as_ref(), &moved, &wrapped).unwrap_err(), GroupKeyError::Decrypt);
    }
    for index in 0..wrapped.len() {
        let mut tampered = wrapped.clone();
        tampered[index] ^= 1;
        assert!(unwrap_group_key(account.as_ref(), &info, &tampered).is_err(), "byte {index}");
    }
}

#[test]
fn contexts_with_shifted_field_boundaries_differ() {
    assert_ne!(wrap_info("ab", 1, "c", 1).unwrap(), wrap_info("a", 1, "bc", 1).unwrap());
    assert_eq!(wrap_info("", 1, "a", 1).unwrap_err(), GroupKeyError::Invalid);
    assert_eq!(wrap_info("a", 0, "a", 1).unwrap_err(), GroupKeyError::Invalid);
    assert_eq!(wrap_info(&"a".repeat(MAX_FIELD + 1), 1, "a", 1).unwrap_err(), GroupKeyError::Invalid);
}

#[test]
fn a_low_order_recipient_key_is_refused() {
    assert_eq!(seal(&[0u8; 32], b"x", b"secret").unwrap_err(), GroupKeyError::Invalid);
}

#[test]
fn a_message_round_trips_and_any_change_is_refused() {
    let group_key = generate_key().unwrap();
    let signer = generate_key().unwrap();
    let device = SigningKey::from_bytes(&signer).verifying_key().to_bytes();
    let sent = encrypt_message(group_key.as_ref(), &context_for("m1"), b"hello", signer.as_ref()).unwrap();
    let read = |context: &MessageContext<'_>, nonce: &[u8], ciphertext: &[u8], signature: &[u8], key: &[u8], public: &[u8]| decrypt_message(key, context, nonce, ciphertext, signature, public);
    assert_eq!(&**read(&context_for("m1"), &sent.nonce, &sent.ciphertext, &sent.signature, group_key.as_ref(), &device).unwrap(), b"hello");

    // Another message ID, conversation, version, sender or device: the signature no longer covers it.
    for context in [
        context_for("m2"),
        MessageContext { conversation: "sg_other", ..context_for("m1") },
        MessageContext { version: 4, ..context_for("m1") },
        MessageContext { sender: "bob", ..context_for("m1") },
        MessageContext { device: "xd_pc", ..context_for("m1") },
    ] {
        assert_eq!(read(&context, &sent.nonce, &sent.ciphertext, &sent.signature, group_key.as_ref(), &device).unwrap_err(), GroupKeyError::Signature);
    }
    let mut ciphertext = sent.ciphertext.clone();
    ciphertext[0] ^= 1;
    assert_eq!(read(&context_for("m1"), &sent.nonce, &ciphertext, &sent.signature, group_key.as_ref(), &device).unwrap_err(), GroupKeyError::Signature);
    let mut nonce = sent.nonce;
    nonce[0] ^= 1;
    assert_eq!(read(&context_for("m1"), &nonce, &sent.ciphertext, &sent.signature, group_key.as_ref(), &device).unwrap_err(), GroupKeyError::Signature);

    // A member who holds the group key but signs as itself cannot pass as the claimed device.
    let impostor = generate_key().unwrap();
    let forged = encrypt_message(group_key.as_ref(), &context_for("m1"), b"hello", impostor.as_ref()).unwrap();
    assert_eq!(read(&context_for("m1"), &forged.nonce, &forged.ciphertext, &forged.signature, group_key.as_ref(), &device).unwrap_err(), GroupKeyError::Signature);

    // A correctly signed message under another group key does not decrypt.
    let other = generate_key().unwrap();
    assert_eq!(read(&context_for("m1"), &sent.nonce, &sent.ciphertext, &sent.signature, other.as_ref(), &device).unwrap_err(), GroupKeyError::Decrypt);
}

#[test]
fn oversized_messages_are_refused() {
    let group_key = generate_key().unwrap();
    let signer = generate_key().unwrap();
    let large = vec![0u8; MAX_MESSAGE + 1];
    assert_eq!(encrypt_message(group_key.as_ref(), &context_for("m1"), &large, signer.as_ref()).err(), Some(GroupKeyError::Invalid));
}

#[test]
fn call_keys_differ_per_call_and_per_version() {
    let group_key = [7u8; 32];
    let first = call_key(&group_key, "sg_team", 1, "call-a").unwrap();
    assert_ne!(*first, *call_key(&group_key, "sg_team", 1, "call-b").unwrap());
    assert_ne!(*first, *call_key(&group_key, "sg_team", 2, "call-a").unwrap());
    assert_eq!(*first, *call_key(&group_key, "sg_team", 1, "call-a").unwrap());
}

/// Fixed inputs shared with the chat server's Go test (internal/rpc/chat/e2ee_seal_test.go): the
/// server must open exactly these bytes for audit copies.
#[test]
fn sealing_matches_the_shared_vector() {
    let recipient_secret = [0x11u8; 32];
    let ephemeral = StaticSecret::from([0x22u8; 32]);
    let recipient = public_key(&recipient_secret).unwrap();
    let info = wrap_info("sg_vector", 1, "audit", 1).unwrap();
    let sealed = seal_with(&ephemeral, &recipient, &info, &[0x33u8; 32]).unwrap();
    assert_eq!(hex(&recipient), VECTOR_RECIPIENT);
    assert_eq!(hex(&info), VECTOR_INFO);
    assert_eq!(hex(&sealed), VECTOR_SEALED);
    assert_eq!(*unwrap_group_key(&recipient_secret, &info, &sealed).unwrap(), [0x33u8; 32]);
    assert_eq!(hex(call_key(&[0x44u8; 32], "sg_vector", 1, "call").unwrap().as_ref()), VECTOR_CALL);
}

const VECTOR_RECIPIENT: &str = "7b4e909bbe7ffe44c465a220037d608ee35897d31ef972f07f74892cb0f73f13";
const VECTOR_INFO: &str = "78696d2f67726f75702d6b65792f76320000000973675f766563746f72000000080000000000000001000000056175646974000000080000000000000001";
const VECTOR_SEALED: &str = "0faa684ed28867b97f4a6a2dee5df8ce974e76b7018e3f22a1c4cf2678570f20df671a1c397f1c6d0507db677e7a97dfcb830db0292141b7f1b51aa2fca5eed09e79151ceb33e8010f34d01834818cf9";
const VECTOR_CALL: &str = "6289f15148856629986e5a00bb9d265df0a192d5cd2e17095316e5c128db65ff";
