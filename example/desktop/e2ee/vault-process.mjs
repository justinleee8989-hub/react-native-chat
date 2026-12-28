// The desktop key vault process (DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md), started by
// vault-host.cjs as an Electron utility process. It loads no web content: only the vault code and
// the wasm key functions from the app's own bundle. The main process is its only peer; it hands
// over the Keychain-sealed root keys, shows the confirmations, and relays the page's requests
// after checking where they came from.
// An ES module because the vault bundle it imports is one; .mjs because the staged package.json
// names no "type", which would make a .js entry CommonJS.
import { randomBytes, webcrypto } from 'node:crypto'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { net } from 'electron'
import { accountFiles, serveVault } from './vault-service.cjs'

/** `module` and `wasm` are the vault bundle stage.cjs recorded (package.json ximVault), as absolute paths. */
async function start ({ module, wasm: wasmFile, data, chat }, ask) {
  const { createVault, wasmKeys, wasm } = await import(pathToFileURL(module).href)
  wasm.initSync({ module: await fs.readFile(wasmFile) })
  return createVault({
    keys: wasmKeys(wasm),
    rootKey: async (scope, existingState) => {
      const key = await ask('rootKey', { scope, existingState })
      if (!(key instanceof Uint8Array) || key.byteLength !== 32)
        throw new Error('Desktop encryption key is unavailable')
      return key
    },
    removeRootKey: scope => ask('removeRootKey', { scope }),
    files: accountFiles(data),
    confirm: request => ask('confirm', { request }),
    subtle: webcrypto.subtle,
    random: length => new Uint8Array(randomBytes(length)),
    chatURL: typeof chat === 'string' ? chat : undefined,
    // Group-key copies go to the chat server through Chromium's network stack, as the page's
    // requests do (system certificates and proxy settings), not Node's own.
    fetch: net.fetch.bind(net),
  })
}

serveVault(process.parentPort, start)
