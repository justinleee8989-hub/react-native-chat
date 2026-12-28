const { randomBytes } = require('node:crypto')
const { constants } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')

const maximumEnvelopeBytes = 4096
// How long one system keyring call may take. macOS can hold it behind a Keychain prompt, and after
// the user answered it a call has been seen never to settle; without a limit the app waited forever.
// Long enough to notice the prompt and type the login password (30s was not, on a Mac).
const keyringTimeoutMs = 120000

/** The system keyring refused, failed or did not answer in time (`code` XIM_KEYRING). */
function keyringError (message) {
  return Object.assign(new Error(message), { code: 'XIM_KEYRING' })
}

function validScope (scope) {
  return typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope)
}

function createKeyring ({ directory, safeStorage, platform = process.platform, timeout = keyringTimeoutMs }) {
  const pending = new Map()
  // One system keyring call, within `timeout`; every failure becomes a keyring error. A call that
  // timed out is left to settle on its own: the next try asks again.
  const system = work => {
    let timer
    const limit = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(keyringError('The system encryption keyring did not answer')), timeout)
    })
    return Promise.race([Promise.resolve().then(work), limit]).catch(error => {
      throw error?.code === 'XIM_KEYRING' ? error : keyringError('The system encryption keyring failed')
    }).finally(() => clearTimeout(timer))
  }
  // The asynchronous safeStorage calls (the synchronous ones are deprecated in Electron 45); the
  // synchronous ones only where a runtime has no asynchronous API. Never one after the other: after a
  // declined Keychain prompt, the synchronous call asked again with a second prompt, which the app
  // then waited on (behind its window, unseen).
  const available = () => system(async () => typeof safeStorage.isAsyncEncryptionAvailable === 'function'
    ? await safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable())
  const encrypt = value => system(async () => typeof safeStorage.encryptStringAsync === 'function'
    ? await safeStorage.encryptStringAsync(value) : safeStorage.encryptString(value))
  const decrypt = buffer => system(async () => {
    if (typeof safeStorage.decryptStringAsync !== 'function')
      return safeStorage.decryptString(buffer)
    const value = await safeStorage.decryptStringAsync(buffer)
    return typeof value === 'string' ? value : value?.result
  })
  // Makes a new or removed file name durable. Windows cannot flush a directory (EPERM); NTFS
  // journals the name change itself.
  async function syncDirectory () {
    if (platform === 'win32')
      return
    const parent = await fs.open(directory, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      await parent.sync()
    } finally {
      await parent.close()
    }
  }

  async function prepareDirectory () {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    const stat = await fs.lstat(directory)
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error('Desktop encryption storage is unavailable')
  }

  async function read (scope) {
    let handle
    try {
      handle = await fs.open(path.join(directory, scope + '.key'), constants.O_RDONLY | constants.O_NOFOLLOW)
    } catch (error) {
      if (error.code === 'ENOENT')
        return undefined
      throw error
    }
    let key
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size < 1 || stat.size > maximumEnvelopeBytes)
        throw new Error('Invalid desktop encryption envelope')
      const buffer = Buffer.alloc(stat.size + 1)
      let received = 0
      while (received < buffer.length) {
        const { bytesRead } = await handle.read(buffer, received, buffer.length - received, received)
        if (!bytesRead)
          break
        received += bytesRead
      }
      if (received !== stat.size)
        throw new Error('Desktop encryption envelope changed')
      const raw = JSON.parse(await decrypt(buffer.subarray(0, received)))
      if (raw?.version !== 1 || raw.scope !== scope || typeof raw.key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(raw.key))
        throw new Error('Invalid desktop encryption envelope')
      key = Buffer.from(raw.key, 'base64')
      if (key.length !== 32 || key.toString('base64') !== raw.key) {
        key.fill(0)
        throw new Error('Invalid desktop encryption key')
      }
      return key
    } finally {
      try {
        await handle.close()
      } catch (error) {
        key?.fill(0)
        throw error
      }
    }
  }

  async function create (scope) {
    const key = randomBytes(32)
    let staged
    let ownsStaged = false
    let saved
    try {
      const encrypted = await encrypt(JSON.stringify({ version: 1, scope, key: key.toString('base64') }))
      if (!Buffer.isBuffer(encrypted) || !encrypted.length || encrypted.length > maximumEnvelopeBytes)
        throw new Error('Invalid desktop encryption envelope')
      staged = path.join(directory, randomBytes(16).toString('hex') + '.pending')
      const handle = await fs.open(staged, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600)
      ownsStaged = true
      try {
        await handle.writeFile(encrypted)
        await handle.sync()
      } finally {
        await handle.close()
      }
      try {
        // Publish without replacing an existing key, including a concurrent process.
        await fs.link(staged, path.join(directory, scope + '.key'))
      } catch (error) {
        if (error.code !== 'EEXIST')
          throw error
      }
      await syncDirectory()
      saved = await read(scope)
      if (!saved)
        throw new Error('Desktop encryption key is missing')
      return saved
    } finally {
      key.fill(0)
      if (ownsStaged)
        await fs.unlink(staged).catch(error => {
          if (error.code !== 'ENOENT') {
            saved?.fill(0)
            throw error
          }
        })
    }
  }

  const serialize = (scope, run) => {
    const result = (pending.get(scope) ?? Promise.resolve()).then(run, run)
    // Never retain a resolved raw-key promise.
    const barrier = result.then(() => undefined, () => undefined)
    pending.set(scope, barrier)
    void barrier.then(() => {
      if (pending.get(scope) === barrier)
        pending.delete(scope)
    })
    return result
  }

  return {
    remove (scope) {
      if (!validScope(scope))
        return Promise.reject(new Error('Invalid desktop encryption scope'))
      return serialize(scope, async () => {
        await prepareDirectory()
        const filename = path.join(directory, scope + '.key')
        try {
          const stat = await fs.lstat(filename)
          if (!stat.isFile() || stat.isSymbolicLink())
            throw new Error('Invalid desktop encryption envelope')
          await fs.unlink(filename)
        } catch (error) {
          if (error.code !== 'ENOENT')
            throw error
        }
        await syncDirectory()
      })
    },
    readOrCreate (scope, existingState) {
      if (!validScope(scope) || typeof existingState !== 'boolean')
        return Promise.reject(new Error('Invalid desktop encryption scope'))
      const run = async () => {
        if (!await available())
          throw keyringError('The system encryption keyring is unavailable')
        await prepareDirectory()
        const key = await read(scope)
        if (key)
          return key
        if (existingState)
          throw new Error('Desktop encryption key is missing')
        return create(scope)
      }
      return serialize(scope, run)
    },
  }
}

module.exports = { createKeyring, keyringTimeoutMs, validScope }
