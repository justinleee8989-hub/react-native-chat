// The parts of the key vault process (vault-process.mjs) that need no Electron: its account files,
// what it may say of a failure, and its messages with the main process (vault-host.cjs).
const { randomBytes } = require('node:crypto')
const { constants } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')

/** The vault's account records in `directory`: one file per account, named by its hash. */
function accountFiles (directory) {
  const named = name => {
    if (typeof name !== 'string' || !/^[a-f0-9]{64}\.account$/.test(name))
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
      const file = named(name)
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
        await fs.rename(staged, file)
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

/**
 * What a failed call may tell the page: only the messages the key functions and the vault reject
 * with, never paths or key material. The page matches them by name
 * (features/im/infrastructure/e2ee/desktop-vault/errors.ts).
 */
function failureOf (error) {
  const message = error instanceof Error ? error.message : ''
  return /^(?:Invalid|Decrypt|Signature|Random|Recovery|Request|Expired|Response|Declined|Keyring|Request:\d{1,10})$/.test(message) ? message : 'Invalid'
}

/**
 * Serves the vault over `parent` (process.parentPort). `start(init, ask)` makes the vault from the
 * main process's init message; `ask(type, fields)` asks the main process (root keys, confirmations)
 * and resolves with its answer. Calls before init, and a second init, are ignored.
 */
function serveVault (parent, start) {
  const pending = new Map()
  let next = 1
  let vault
  const ask = (type, fields) => {
    const id = next++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      parent.postMessage({ type, id, ...fields })
    })
  }
  parent.on('message', ({ data }) => {
    if (data?.type === 'init' && !vault) {
      vault = Promise.resolve().then(() => start(data, ask))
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
}

module.exports = { accountFiles, failureOf, serveVault }
