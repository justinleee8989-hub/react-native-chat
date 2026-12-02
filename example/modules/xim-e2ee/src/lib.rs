//! XIM encryption keys: account secrets, group keys, message sealing, pairing and attachment
//! encryption (group-key design, docs/openim/XIM_E2EE_GROUP_KEY_DESIGN_2026-12-02.md).
//! The native and Web bindings expose the same stateless functions; callers keep the state.

pub mod account_secrets;
pub mod certificate;
pub mod group_key;
pub mod keys_api;
pub mod media;
pub mod pairing;
pub mod recovery;

#[cfg(not(target_arch = "wasm32"))]
mod media_file;

// Range reads serve only the native bindings and the web worker.
#[cfg(any(test, feature = "native-bindings", target_arch = "wasm32"))]
mod media_range;

#[cfg(all(test, not(target_arch = "wasm32")))]
mod test_spawn;

#[cfg(all(feature = "native-bindings", not(target_arch = "wasm32")))]
mod bindings_keys;
#[cfg(all(feature = "native-bindings", not(target_arch = "wasm32")))]
mod bindings_media;

#[cfg(all(feature = "native-bindings", not(target_arch = "wasm32")))]
uniffi::setup_scaffolding!();

#[cfg(target_arch = "wasm32")]
mod web_keys;
#[cfg(target_arch = "wasm32")]
mod web_media;
