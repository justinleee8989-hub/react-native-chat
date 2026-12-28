// The desktop key vault's code, loaded by desktop/e2ee/vault-process.mjs in its own utility
// process (never in the page): the vault, the key functions, and the wasm they run on.
import * as wasm from './vendor/xim_e2ee.js'
export { createVault } from '../../../features/im/infrastructure/e2ee/desktop-vault/vault.ts'
export { wasmKeys } from '../../../features/im/infrastructure/e2ee/group-keys/wasm-keys.ts'
export { wasm }
