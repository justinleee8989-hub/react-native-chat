// The desktop key vault process (DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md), started by
// vault-host.cjs as an Electron utility process. It loads no web content: only the vault code and
// the wasm key functions from the app's own bundle. The main process is its only peer; it hands
// over the Keychain-sealed root keys, shows the confirmations, and relays the page's requests
// after checking where they came from.
import { randomBytes, webcrypto } from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { net } from 'electron'

const parent = process.parentPort
const pending = new Map()
let next = 1

/** Asks the main process; resolves with its reply's value. */
function ask (type, fields) {
  const id = next++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    parent.postMessage({ type, id, ...fields })
  })
}

function files (directory) {
  const named = name => {
    if (!/^[a-f0-9]{64}\.account$/.test(name))
      throw new Error('Invalid')
    return path.join(directory, name)
  }
  return {
    async read (name) {
      try {
        return new Uint8Array(await fs.readFile(named(name)))
      } catch (error) {
        if (error.code === 'ENOENT')
          return undefined
        throw error
      }
    },
    async write (name, bytes) {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 })
      // Each write has its own temporary file, so two writes never share one (code review 9).
      const staged = path.join(directory, `${randomBytes(16).toString('hex')}.part`)
      const handle = await fs.open(staged, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600)
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        await handle.close()
      }
      try {
        await fs.rename(staged, named(name))
      } catch (error) {
        await fs.unlink(staged).catch(() => {})
        throw error
      }
    },
    async remove (name) {
      await fs.rm(named(name), { force: true })
    },
  }
}

async function start ({ web, data, chat }) {
  // Group-key copies go to the chat server through Chromium's network stack, as the page's requests
  // do (system certificates and proxy settings), not Node's own.
  globalThis.fetch = net.fetch.bind(net)
  const bundle = path.join(web, 'xim-e2ee/v9')
  const { createVault, wasmKeys, wasm } = await import(pathToFileURL(path.join(bundle, 'vault.js')).href)
  wasm.initSync({ module: await fs.readFile(path.join(bundle, 'modules/xim-e2ee/web/vendor/xim_e2ee_bg.wasm')) })
  return createVault({
    keys: wasmKeys(wasm),
    rootKey: async (scope, existingState) => {
      const key = await ask('rootKey', { scope, existingState })
      if (!(key instanceof Uint8Array) || key.byteLength !== 32)
        throw new Error('Desktop encryption key is unavailable')
      return key
    },
    removeRootKey: scope => ask('removeRootKey', { scope }),
    files: files(data),
    confirm: request => ask('confirm', { request }),
    subtle: webcrypto.subtle,
    random: length => new Uint8Array(randomBytes(length)),
    chatURL: typeof chat === 'string' ? chat : undefined,
  })
}

// Only messages a key function rejects with are passed on: never paths or key material.
const failureOf = error => {
  const message = error instanceof Error ? error.message : ''
  return /^(?:Invalid|Decrypt|Signature|Random|Recovery|Request|Expired|Response|Declined|Keyring|Request:\d{1,10})$/.test(message) ? message : 'Invalid'
}

let vault
parent.on('message', ({ data }) => {
  if (data?.type === 'init' && !vault) {
    vault = start(data)
    vault.then(() => parent.postMessage({ type: 'ready' }), () => parent.postMessage({ type: 'failed' }))
    return
  }
  if (data?.type === 'answer') {
    const waiting = pending.get(data.id)
    pending.delete(data.id)
    if (data.ok)
      waiting?.resolve(data.value)
    else
      waiting?.reject(new Error(data.error ?? 'Invalid'))
    return
  }
  if (data?.type === 'call' && vault) {
    vault.then(ready => ready.call(data.method, data.args))
      .then(value => parent.postMessage({ type: 'reply', id: data.id, ok: true, value }),
        error => parent.postMessage({ type: 'reply', id: data.id, ok: false, error: failureOf(error) }))
  }
})
