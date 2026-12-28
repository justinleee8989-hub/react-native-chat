import assert from 'node:assert/strict'
import { randomBytes, webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createAccountKeys } from '../group-keys/account-keys.ts'
import { wasmKeys } from '../group-keys/wasm-keys.ts'
import { createVault } from './vault.ts'

// The desktop key vault on the real key functions (the wasm-bindgen output, as prepare-e2ee-web
// reads it), with the page's account code driving it as the desktop app does.
const assets = process.env.XIM_E2EE_WASM_ASSETS
const skip = assets ? false : 'set XIM_E2EE_WASM_ASSETS to the wasm-bindgen output'
let wasm
const keysOf = async () => {
  wasm ??= await import(join(assets, 'xim_e2ee.js')).then(module => {
    module.initSync({ module: readFileSync(join(assets, 'xim_e2ee_bg.wasm')) })
    return module
  })
  return wasmKeys(wasm)
}

const scope = 'ab'.repeat(32)
const user = 'me'

async function setup ({ answer = () => true } = {}) {
  const keys = await keysOf()
  const files = new Map()
  const asked = []
  const roots = new Map()
  const vault = createVault({
    keys,
    rootKey: async (name, existing) => {
      if (!roots.has(name)) {
        if (existing)
          throw new Error('missing')
        roots.set(name, randomBytes(32))
      }
      return new Uint8Array(roots.get(name))
    },
    removeRootKey: async name => { roots.delete(name) },
    files: {
      read: async name => files.get(name)?.slice(),
      write: async (name, bytes) => { files.set(name, bytes.slice()) },
      remove: async name => { files.delete(name) },
    },
    confirm: async request => {
      asked.push(request)
      return answer(request)
    },
    subtle: webcrypto.subtle,
    random: length => new Uint8Array(randomBytes(length)),
  })
  // What the page has: KeysPort calls and the account store, both through the vault.
  const port = new Proxy({}, { get: (_, name) => (...args) => vault.call(`keys.${String(name)}`, args) })
  const store = {
    read: () => vault.call('account.read', [scope, user]),
    write: account => vault.call('account.write', [scope, user, account]),
    clear: () => vault.call('account.clear', [scope, user]),
  }
  const server = { account: undefined, devices: [] }
  const api = {
    accountGet: async () => server.account,
    accountSet: async record => { server.account = { sskPublic: record.sskPublic, aeks: [record.aek], sealed: record.sealed } },
    deviceRegister: async device => {
      assert.equal(await keys.verifyDevice(server.account.sskPublic, user, device.deviceID, device.dskPublic, device.encryptionPublic, device.issuedAt, device.certificate), true)
      server.devices.push(device)
    },
    deviceRevoke: async () => {},
  }
  const accountKeys = createAccountKeys({ keys: port, api, store, userID: user, platform: 'macOS' })
  return { keys, vault, port, store, files, asked, server, accountKeys }
}

const isHandle = value => value instanceof Uint8Array && value.byteLength === 24 && String.fromCharCode(...value.subarray(0, 4)) === 'XIMV'

test('turning encryption on through the vault leaves the page only handles, and the server a certified device', { skip }, async () => {
  const env = await setup()
  const account = await env.accountKeys.enable('xd_desk')
  assert.equal(account.phase, 'active')
  assert.ok(isHandle(account.secrets))
  assert.ok(isHandle(account.signingSeed))
  assert.match(account.recoveryCode, /^xim-vault:[a-f0-9]{40}$/)
  assert.equal(env.server.devices.length, 1)
  // Read back later (a new page), the same handles.
  const again = await env.store.read()
  assert.deepEqual(again.secrets, account.secrets)
  assert.equal(again.recoveryCode, account.recoveryCode)
  // The vault's file holds neither the recovery code nor anything readable.
  const [file] = env.files.values()
  const code = await env.vault.call('keys.revealRecoveryCode', [account.recoveryCode])
  assert.match(code, /^[A-Z0-9-]{20,}$/)
  assert.equal(Buffer.from(file).includes(Buffer.from(code)), false)
  assert.deepEqual(env.asked, [{ kind: 'recoveryCode' }])
  // The handles work as arguments: the account's public keys match the server's.
  const view = await env.port.accountPublic(account.secrets)
  assert.deepEqual(view.sskPublic, env.server.account.sskPublic)
})

test('the vault certifies only this device\'s own key', { skip }, async () => {
  const env = await setup()
  const account = await env.accountKeys.enable('xd_desk')
  const strangerSeed = await env.keys.generateKey()
  const strangerSigning = await env.keys.signingPublic(strangerSeed)
  const strangerEncryption = await env.keys.publicKey(await env.keys.generateKey())
  await assert.rejects(env.port.certifyDevice(account.secrets, user, 'xd_attacker', strangerSigning, strangerEncryption, Date.now()), /Invalid/)
  await assert.rejects(env.port.certifyDevice(account.secrets, user, 'xd_desk', strangerSigning, strangerEncryption, Date.now()), /Invalid/)
})

test('what would hand the account away waits for the user, and stops when they decline', { skip }, async () => {
  const env = await setup({ answer: request => request.kind === 'signIn' })
  const account = await env.accountKeys.enable('xd_desk')
  // Approving this sign-in: allowed.
  const signature = await env.port.signSessionApproval(account.signingSeed, user, 'xd_desk', new Uint8Array(32))
  assert.equal(signature.byteLength, 64)
  // Removing another device, showing the code, approving a pairing: declined.
  await assert.rejects(env.port.signDeviceRevocation(account.secrets, user, 'xd_other', Date.now()), /Declined/)
  await assert.rejects(env.port.revealRecoveryCode(account.recoveryCode), /Declined/)
  const scopeOfPairing = { server: 'https://x.test', user, now: Date.now() }
  const begun = await env.keys.pairingBegin(scopeOfPairing, 'xd_new', await env.keys.generateKey(), 300000)
  await assert.rejects(env.port.pairingApprove(scopeOfPairing, begun.request, 'xd_desk', account.secrets, account.recoveryCode), /Declined/)
  assert.deepEqual(env.asked.map(request => request.kind), ['signIn', 'revokeDevice', 'recoveryCode', 'pairing'])
  assert.equal(env.asked[3].device, 'xd_new')
  // Signing itself out asks nothing.
  await env.port.signDeviceRevocation(account.secrets, user, 'xd_desk', Date.now())
  assert.equal(env.asked.length, 4)
})

test('sealed records round-trip, the account record stays the vault\'s, and plain secrets are refused', { skip }, async () => {
  const env = await setup()
  const sealed = await env.vault.call('seal', [scope, false, 'me:group:g1', new Uint8Array([1, 2, 3])])
  assert.deepEqual([...await env.vault.call('open', [scope, true, 'me:group:g1', sealed.iv, sealed.data])], [1, 2, 3])
  await assert.rejects(env.vault.call('open', [scope, true, 'me:group:g2', sealed.iv, sealed.data]))
  await assert.rejects(env.vault.call('seal', [scope, false, 'me:account', new Uint8Array(1)]), /Invalid/)
  await assert.rejects(env.vault.call('open', [scope, true, 'me:account', sealed.iv, sealed.data]), /Invalid/)
  await assert.rejects(env.vault.call('keys.steal', []), /Invalid/)
  await assert.rejects(env.vault.call('account.write', [scope, user, { userID: user, deviceID: 'd', phase: 'active', recoveryCode: 'x',
    secrets: new Uint8Array(64), signingSeed: new Uint8Array(32), encryptionPublic: new Uint8Array(32), issuedAt: 1 }]), /Invalid/)
  // A forged handle is not one.
  const forged = new Uint8Array(24)
  forged.set([0x58, 0x49, 0x4d, 0x56])
  await assert.rejects(env.port.accountPublic(forged), /Invalid/)
})

test('a recovery code the user types restores the account, and the vault keeps it behind a handle', { skip }, async () => {
  const first = await setup()
  const account = await first.accountKeys.enable('xd_first')
  const code = await first.vault.call('keys.revealRecoveryCode', [account.recoveryCode])
  const second = await setup()
  second.server.account = first.server.account
  const restored = await second.accountKeys.restore('xd_second', code)
  assert.ok(isHandle(restored.secrets))
  assert.match((await second.store.read()).recoveryCode, /^xim-vault:/)
  assert.equal(second.server.devices.length, 1)
})
