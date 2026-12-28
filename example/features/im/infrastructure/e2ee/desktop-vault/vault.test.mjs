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
    chatURL: 'https://chat.test/api',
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
  const sealed = await env.vault.call('seal', [scope, false, 'me:outbox:c1:m1', new Uint8Array([1, 2, 3])])
  assert.deepEqual([...await env.vault.call('open', [scope, true, 'me:outbox:c1:m1', sealed.iv, sealed.data])], [1, 2, 3])
  await assert.rejects(env.vault.call('open', [scope, true, 'me:outbox:c1:m2', sealed.iv, sealed.data]))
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

// Step 2 (design §5.5): group keys stay in the vault too.
const context = { conversation: 'si_a_b', version: 1, sender: user, device: 'xd_desk', messageID: 'm1' }

test('group keys reach the page only as handles, and are kept sealed by the vault', { skip }, async () => {
  const env = await setup()
  const account = await env.accountKeys.enable('xd_desk')
  const view = await env.port.accountPublic(account.secrets)
  const aek = view.aeks[view.aeks.length - 1]
  // Sealed to this account by someone holding the key.
  const groupKey = await env.keys.generateKey()
  const wrap = await env.keys.wrapGroupKey(aek.public, 'si_a_b', 1, user, aek.version, groupKey)
  const opened = await env.port.unwrapGroupKey(account.secrets, 'si_a_b', 1, user, aek.version, wrap)
  assert.ok(isHandle(opened))
  // It works as the key: a message sealed with the real key opens through the handle, and back.
  const dsk = await env.keys.generateKey()
  const devicePublic = await env.keys.signingPublic(dsk)
  const sealed = await env.keys.encryptMessage(groupKey, context, new TextEncoder().encode('hello'), dsk)
  assert.equal(new TextDecoder().decode(await env.port.decryptMessage(opened, context, sealed, devicePublic)), 'hello')
  // Its commitment is the key's.
  const { groupKeyCommitment } = await import('../group-keys/commitment.ts')
  const sha256 = async bytes => new Uint8Array(await webcrypto.subtle.digest('SHA-256', bytes))
  assert.deepEqual(await env.vault.call('keys.groupKeyCommitment', [opened]), await groupKeyCommitment(sha256, groupKey))
  // Kept sealed: the record opens again as handles, never as the key.
  const aad = 'me:group:si_a_b'
  const record = await env.vault.call('groups.seal', [scope, true, aad, [[1, opened]]])
  const back = await env.vault.call('groups.open', [scope, true, aad, record.iv, record.data])
  assert.deepEqual(back, [[1, opened]])
  assert.equal(Buffer.from(record.data).includes(Buffer.from(groupKey)), false)
  // Nothing hands the page the key itself: plain open/seal refuse group records, groups.seal takes only handles.
  await assert.rejects(env.vault.call('open', [scope, true, aad, record.iv, record.data]), /Invalid/)
  await assert.rejects(env.vault.call('seal', [scope, true, aad, new Uint8Array(32)]), /Invalid/)
  await assert.rejects(env.vault.call('groups.seal', [scope, true, aad, [[1, groupKey]]]), /Invalid/)
})

// A chat server for groups.create / groups.share: one conversation whose members are `me` and Bob.
const b64 = bytes => Buffer.from(bytes).toString('base64')
async function chatServer (env, account, { version = 1, missing = ['bob'] } = {}) {
  const bob = await env.keys.newAccount('bob', 1)
  const bobView = await env.keys.accountPublic(bob.secrets)
  const bobSignature = await env.keys.signAek(bob.secrets, 'bob')
  const mine = await env.port.accountPublic(account.secrets)
  const mineSignature = await env.port.signAek(account.secrets, user)
  const auditSecret = await env.keys.generateKey()
  const member = (userID, view, signature) => ({ userID, sskPublic: b64(view.sskPublic),
    aek: { version: view.aeks.at(-1).version, public: b64(view.aeks.at(-1).public), signature: b64(signature) }, oldestVersion: 1 })
  const state = { version, rekey: false, missing, withoutKey: [], auditKeyVersion: 1, auditPublic: b64(await env.keys.publicKey(auditSecret)),
    members: [member(user, mine, mineSignature), member('bob', bobView, bobSignature)] }
  const sent = []
  const previous = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const endpoint = String(url).replace('https://chat.test/api/e2ee/', '')
    const body = JSON.parse(init.body)
    sent.push({ endpoint, token: init.headers.token, body })
    return { ok: true, json: async () => ({ errCode: 0, data: endpoint === 'key/group/state' ? state : {} }) }
  }
  return { bob, sent, state, restore: () => { globalThis.fetch = previous } }
}

test('copies for others are made and sent by the vault, for the members the chat server lists', { skip }, async () => {
  const env = await setup()
  const account = await env.accountKeys.enable('xd_desk')
  const server = await chatServer(env, account, { version: 0, missing: [] })
  try {
    // A new version: sealed to both members and the audit key, sent with the account's own device.
    const made = await env.vault.call('groups.create', [user, 'token-1', 'sg_team', 'create', 1, [user, 'bob']])
    assert.ok(isHandle(made))
    const put = server.sent.find(item => item.endpoint === 'key/group/put')
    assert.equal(put.token, 'token-1')
    assert.equal(put.body.deviceID, 'xd_desk')
    assert.deepEqual(put.body.copies.map(copy => copy.userID).sort(), ['bob', user])
    const bobCopy = put.body.copies.find(copy => copy.userID === 'bob')
    const key = await env.keys.unwrapGroupKey(server.bob.secrets, 'sg_team', 1, 'bob', 1, new Uint8Array(Buffer.from(bobCopy.wrap, 'base64')))
    assert.deepEqual(new Uint8Array(Buffer.from(put.body.keyCommitment, 'base64')), await env.vault.call('keys.groupKeyCommitment', [made]))
    // The page's list must be the server's: otherwise it read an old state, and retries.
    await assert.rejects(env.vault.call('groups.create', [user, 't', 'sg_team', 'create', 1, [user]]), /Request:20215/)
    await assert.rejects(env.vault.call('groups.create', [user, 't', 'sg_team', 'create', 2, [user, 'bob']]), /Request:20215/)

    // Bob is missing a copy: the vault seals the held version to him and sends it.
    server.state.version = 1
    server.state.missing = ['bob']
    server.sent.length = 0
    assert.equal(await env.vault.call('groups.share', [user, 'token-2', 'sg_team', ['bob'], [[1, made]]]), 1)
    const add = server.sent.find(item => item.endpoint === 'key/group/add')
    assert.equal(add.body.copies.length, 1)
    assert.deepEqual(await env.keys.unwrapGroupKey(server.bob.secrets, 'sg_team', 1, 'bob', 1, new Uint8Array(Buffer.from(add.body.copies[0].wrap, 'base64'))), key)
    // Not to someone the page made up, nor to a member the page did not check.
    server.sent.length = 0
    assert.equal(await env.vault.call('groups.share', [user, 't', 'sg_team', ['mallory'], [[1, made]]]), 0)
    assert.equal(await env.vault.call('groups.share', [user, 't', 'sg_team', [], [[1, made]]]), 0)
    assert.equal(server.sent.some(item => item.endpoint === 'key/group/add'), false)
    // A key of another conversation is not shared under this one.
    await assert.rejects(env.vault.call('groups.share', [user, 't', 'sg_other', ['bob'], [[1, made]]]), /Invalid/)
    // Only for the account the vault holds, signed in.
    await assert.rejects(env.vault.call('groups.share', ['bob', 't', 'sg_team', ['bob'], [[1, made]]]), /Invalid/)
  } finally {
    server.restore()
  }
})

test('the page seals a held group key only to this account, under its own conversation', { skip }, async () => {
  const env = await setup()
  const account = await env.accountKeys.enable('xd_desk')
  const view = await env.port.accountPublic(account.secrets)
  const aek = view.aeks[view.aeks.length - 1]
  const stranger = await env.keys.publicKey(await env.keys.generateKey())
  const wrap = await env.keys.wrapGroupKey(aek.public, 'si_a_b', 1, user, aek.version, await env.keys.generateKey())
  const held = await env.port.unwrapGroupKey(account.secrets, 'si_a_b', 1, user, aek.version, wrap)
  // To someone else: refused (that copy would carry the key out of the vault).
  await assert.rejects(env.port.wrapGroupKey(stranger, 'si_a_b', 1, 'mallory', 1, held), /Invalid/)
  // To this account's own key (resharing after an AEK rotation): allowed, but only under its conversation.
  assert.ok((await env.port.wrapGroupKey(aek.public, 'si_a_b', 1, user, aek.version, held)).byteLength > 32)
  await assert.rejects(env.port.wrapGroupKey(aek.public, 'sg_other', 1, user, aek.version, held), /Invalid/)
  // Nor stored as another conversation's key, nor used to make one up: a key made here is no one's yet.
  await assert.rejects(env.vault.call('groups.seal', [scope, true, 'me:group:sg_other', [[1, held]]]), /Invalid/)
  const made = await env.port.generateSecret()
  await assert.rejects(env.port.wrapGroupKey(stranger, 'sg_g', 1, 'bob', 1, made), /Invalid/)
  await assert.rejects(env.port.wrapGroupKey(aek.public, 'sg_g', 1, user, aek.version, made), /Invalid/)
})

test('account secrets are sealed and stored only with their own recovery code', { skip }, async () => {
  const env = await setup()
  const account = await env.accountKeys.enable('xd_desk')
  // A code the page chose would let it open the sealed secrets elsewhere.
  await assert.rejects(env.port.sealSecrets(user, 'chosen-by-the-page', account.secrets), /Invalid/)
  await assert.rejects(env.store.write({ ...account, recoveryCode: 'chosen-by-the-page' }), /Invalid/)
  // Its own code (the handle) still works, as account-keys uses it.
  assert.ok((await env.port.sealSecrets(user, account.recoveryCode, account.secrets)).byteLength > 32)
  await env.store.write({ ...account })
})
