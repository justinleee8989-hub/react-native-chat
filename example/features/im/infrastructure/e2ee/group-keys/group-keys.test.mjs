import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createAccountKeys } from './account-keys.ts'
import { createDeviceDirectory } from './device-directory.ts'
import { MissingGroupKeyError, UnverifiedMessageError, createGroupKeys } from './group-keys.ts'
import { groupKeyCommitment } from './commitment.ts'
import { wasmKeys } from './wasm-keys.ts'
import { E2EERequestError } from '../api-transport.ts'
import { createHash } from 'node:crypto'

const sha256 = async bytes => new Uint8Array(createHash('sha256').update(bytes).digest())

// The freshly built wasm-bindgen output (scripts/build-native.sh web), as prepare-e2ee-web reads it.
const assets = process.env.XIM_E2EE_WASM_ASSETS
const skip = assets ? false : 'set XIM_E2EE_WASM_ASSETS to the wasm-bindgen output'
const load = async () => {
  const wasm = await import(join(assets, 'xim_e2ee.js'))
  wasm.initSync({ module: readFileSync(join(assets, 'xim_e2ee_bg.wasm')) })
  return wasmKeys(wasm)
}

/** The chat server's group-key rules, in memory (internal/rpc/chat/e2ee_group_key.go). */
function fakeServer (keys) {
  const accounts = new Map()
  const devices = new Map()
  const revocations = new Map()
  const previous = new Map()
  const reset = { code: '', until: 0, runs: 0 }
  // The next `addFailures` copy requests fail as a dropped connection would.
  const outage = { addFailures: 0 }
  const same = (a, b) => a.length === b.length && a.every((value, index) => value === b[index])
  const groups = new Map()
  const wraps = []
  const audit = { version: 1, secret: undefined, public: undefined }
  const fail = code => {
    throw new E2EERequestError(code)
  }
  const active = (user, device) => devices.get(user)?.some(item => item.deviceID === device && item.active) || fail(20208)
  const current = account => account.aeks[account.aeks.length - 1]
  const latest = conversation => groups.get(conversation)?.versions.at(-1)
  const view = (user, conversation) => {
    const members = groups.get(conversation)?.members ?? []
    if (!members.includes(user))
      fail(1002)
    return members
  }
  return {
    audit,
    reset,
    outage,
    groups,
    wraps,
    setMembers (conversation, members) {
      groups.set(conversation, { versions: groups.get(conversation)?.versions ?? [], members })
    },
    api (user) {
      return {
        async accountSet ({ deviceID, sskPublic, aek, sealed }) {
          assert.ok(await keys.verifyAek(sskPublic, user, aek.version, aek.public, aek.signature))
          const existing = accounts.get(user)
          if (!existing) {
            assert.equal(aek.version, 1)
            accounts.set(user, { sskPublic, aeks: [aek], sealed })
            return
          }
          active(user, deviceID)
          if (aek.version === current(existing).version + 1)
            existing.aeks.push(aek)
          else if (aek.version !== current(existing).version)
            fail(20220)
          existing.sealed = sealed
        },
        async accountReset ({ sskPublic, aek, sealed, proof }) {
          assert.ok(await keys.verifyAek(sskPublic, user, aek.version, aek.public, aek.signature))
          if (proof.code !== reset.code)
            fail(20006)
          const existing = accounts.get(user)
          if (same(existing.sskPublic, sskPublic))
            return
          if (aek.version !== current(existing).version + 1)
            fail(20220)
          reset.runs++
          previous.set(user, [...previous.get(user) ?? [], { sskPublic: existing.sskPublic, until: reset.until }])
          for (const item of devices.get(user) ?? [])
            item.active = false
          accounts.set(user, { sskPublic, aeks: [aek], sealed })
        },
        async accountGet () {
          const account = accounts.get(user)
          return account && { sskPublic: account.sskPublic, aeks: account.aeks, sealed: account.sealed }
        },
        async accountPublic (users) {
          return users.filter(id => accounts.has(id)).map(id => ({ userID: id, sskPublic: accounts.get(id).sskPublic, aek: current(accounts.get(id)), oldestVersion: accounts.get(id).aeks[0].version }))
        },
        async groupState (deviceID, conversation) {
          active(user, deviceID)
          const members = view(user, conversation)
          const last = latest(conversation)
          const withAccount = members.filter(id => accounts.has(id))
          return {
            version: last?.version ?? 0,
            rekey: !!last && last.members.some(member => !members.includes(member.userID) || current(accounts.get(member.userID)).version > member.aekVersion),
            members: withAccount.map(id => ({ userID: id, sskPublic: accounts.get(id).sskPublic, aek: current(accounts.get(id)), oldestVersion: accounts.get(id).aeks[0].version })),
            missing: last ? withAccount.filter(id => !wraps.some(wrap => wrap.conversationID === conversation && wrap.version === last.version && wrap.userID === id
              && wrap.aekVersion >= accounts.get(id).aeks[0].version)) : [],
            withoutKey: members.filter(id => !accounts.has(id)),
            auditKeyVersion: audit.version, auditPublic: audit.public,
          }
        },
        async groupPut ({ deviceID, conversationID, version, auditWrap, keyCommitment, copies }) {
          active(user, deviceID)
          const members = view(user, conversationID)
          if (version !== (latest(conversationID)?.version ?? 0) + 1)
            fail(20215)
          const expected = members.filter(id => accounts.has(id)).sort()
          assert.deepEqual(copies.map(copy => copy.userID).sort(), expected)
          for (const copy of copies)
            assert.equal(copy.aekVersion, current(accounts.get(copy.userID)).version)
          // The real server checks it against the audit copy's key (chat e2ee_audit_wrap_test.go);
          // members here check it against their own copies.
          assert.equal(keyCommitment?.length, 32)
          groups.get(conversationID).versions.push({ version, auditWrap, keyCommitment, members: copies.map(copy => ({ userID: copy.userID, aekVersion: copy.aekVersion })) })
          wraps.push(...copies)
        },
        async groupAdd (deviceID, conversationID, copies) {
          if (outage.addFailures > 0) {
            outage.addFailures--
            throw new Error('connection lost')
          }
          active(user, deviceID)
          const members = view(user, conversationID)
          for (const copy of copies)
            if (!members.includes(copy.userID) || copy.aekVersion !== current(accounts.get(copy.userID)).version)
              fail(20216)
          // As chat AddGroupKeyMembers: someone given a version later is listed on it, at the AEK
          // version of that first copy, so that their leaving or rotating forces a new version.
          for (const copy of copies) {
            const made = groups.get(conversationID).versions.find(item => item.version === copy.version)
            if (made && !made.members.some(member => member.userID === copy.userID))
              made.members.push({ userID: copy.userID, aekVersion: copy.aekVersion })
          }
          for (const copy of copies) {
            const index = wraps.findIndex(wrap => wrap.conversationID === copy.conversationID && wrap.version === copy.version && wrap.userID === copy.userID)
            if (index < 0)
              wraps.push(copy)
            else if (wraps[index].aekVersion < copy.aekVersion)
              wraps[index] = copy
          }
        },
        async groupList (deviceID, conversationID = '') {
          active(user, deviceID)
          const oldest = accounts.get(user)?.aeks[0].version ?? 0
          const commitment = wrap => groups.get(wrap.conversationID)?.versions.find(item => item.version === wrap.version)?.keyCommitment
          return { copies: wraps.filter(wrap => wrap.userID === user && (!conversationID || wrap.conversationID === conversationID) && wrap.aekVersion >= oldest)
            .map(wrap => ({ ...wrap, keyCommitment: commitment(wrap) })), next: '' }
        },
        async deviceRegister (input) {
          assert.ok(await keys.verifyDevice(accounts.get(user).sskPublic, user, input.deviceID, input.dskPublic, input.encryptionPublic, input.issuedAt, input.certificate))
          devices.set(user, [...(devices.get(user) ?? []).filter(item => item.deviceID !== input.deviceID),
            { deviceID: input.deviceID, dskPublic: input.dskPublic, encryptionPublic: input.encryptionPublic, certificate: input.certificate, platform: input.platform, active: true, issuedAt: input.issuedAt }])
        },
        async deviceRevoke ({ targetDeviceID, signature, createdAt }) {
          assert.ok(await keys.verifyDeviceRevocation(accounts.get(user).sskPublic, user, targetDeviceID, createdAt, signature))
          const device = devices.get(user).find(item => item.deviceID === targetDeviceID)
          device.active = false
          revocations.set(user, [...(revocations.get(user) ?? []), { deviceID: targetDeviceID, signature, createdAt }])
        },
        async deviceFind (users) {
          return users.filter(id => accounts.has(id)).map(id => ({ userID: id, sskPublic: accounts.get(id).sskPublic, previousSsks: previous.get(id) ?? [],
            devices: devices.get(id) ?? [], revocations: revocations.get(id) ?? [] }))
        },
      }
    },
  }
}

function memoryStore () {
  const keys = new Map()
  return { async read (conversation) {
    return new Map(keys.get(conversation) ?? [])
  }, async write (conversation, value) {
    keys.set(conversation, new Map(value))
  } }
}

async function device (keys, server, user, deviceID, clock, stateTTL = 0, beforeSeal, vaultGroups) {
  let stored
  const api = server.api(user)
  const accounts = createAccountKeys({ keys, api, userID: user, platform: 'Web', now: clock,
    store: { read: async () => stored, write: async value => {
      stored = value
    }, clear: async () => {
      stored = undefined
    } } })
  const groupKeys = createGroupKeys({ keys, api, directory: createDeviceDirectory(api, keys, { now: clock }), store: memoryStore(), stateTTL, now: clock,
    account: async () => stored, refreshAccount: () => accounts.refresh(), beforeSeal, sha256, vaultGroups })
  return { user, deviceID, accounts, groupKeys, account: () => stored }
}

const text = value => new TextEncoder().encode(value)
const read = value => new TextDecoder().decode(value)

async function world () {
  const keys = await load()
  const server = fakeServer(keys)
  server.audit.secret = await keys.generateKey()
  server.audit.public = await keys.publicKey(server.audit.secret)
  let time = 1767225600000
  const clock = () => ++time
  return { keys, server, clock, device: (user, deviceID, stateTTL, beforeSeal, vaultGroups) => device(keys, server, user, deviceID, clock, stateTTL, beforeSeal, vaultGroups) }
}

const send = async (from, conversation, id, body) => ({ id, from: from.user, data: (await from.groupKeys.seal(conversation, id, text(body))).customElem.data, sentAt: Date.now() + 10 ** 7 })
const receive = async (to, conversation, message) => read(await to.groupKeys.open({ data: message.data, conversationID: conversation, senderID: message.from, messageID: message.id, sentAt: message.sentAt }))

test('members read each other, a new member reads history, and a removed member cannot read new messages', { skip }, async () => {
  const { server, device } = await world()
  const alice = await device('alice', 'xd_alice')
  const bob = await device('bob', 'xd_bob')
  const carol = await device('carol', 'xd_carol')
  await alice.accounts.enable('xd_alice')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])

  const first = await send(alice, 'sg_team', 'm1', 'hello bob')
  assert.equal(await receive(bob, 'sg_team', first), 'hello bob')
  assert.equal(server.groups.get('sg_team').versions.length, 1)
  const reply = await send(bob, 'sg_team', 'm2', 'hi alice')
  assert.equal(await receive(alice, 'sg_team', reply), 'hi alice')

  // Carol joins and turns encryption on: the next send gives her every earlier version.
  await carol.accounts.enable('xd_carol')
  server.setMembers('sg_team', ['alice', 'bob', 'carol'])
  await send(alice, 'sg_team', 'm3', 'welcome')
  assert.equal(await receive(carol, 'sg_team', first), 'hello bob')
  assert.equal(server.groups.get('sg_team').versions.length, 1, 'adding a member does not change the key')

  // Bob leaves: the next send makes version 2 without him.
  server.setMembers('sg_team', ['alice', 'carol'])
  const secret = await send(alice, 'sg_team', 'm4', 'after bob left')
  assert.equal(server.groups.get('sg_team').versions.length, 2)
  assert.equal(await receive(carol, 'sg_team', secret), 'after bob left')
  await assert.rejects(receive(bob, 'sg_team', secret), MissingGroupKeyError)
})

test('members are checked against recorded identities before a key is sealed to them, and a refusal seals nothing', { skip }, async () => {
  const { server, device } = await world()
  const seen = []
  let refuse = true
  const alice = await device('alice', 'xd_alice', 0, async members => {
    seen.push(members.map(member => member.userID).sort())
    if (refuse)
      throw new Error('verified contact changed')
  })
  const bob = await device('bob', 'xd_bob')
  await alice.accounts.enable('xd_alice')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])
  await assert.rejects(send(alice, 'sg_team', 'm1', 'not yet'), /verified contact changed/)
  assert.equal(server.groups.get('sg_team')?.versions.length ?? 0, 0, 'no key version was put')
  refuse = false
  const first = await send(alice, 'sg_team', 'm2', 'now')
  assert.equal(await receive(bob, 'sg_team', first), 'now')
  assert.deepEqual(seen.at(-1), ['alice', 'bob'])
})

test('a copy whose key is not the one the version commits to is not used', { skip }, async () => {
  const { server, device } = await world()
  const alice = await device('alice', 'xd_alice')
  const bob = await device('bob', 'xd_bob')
  await alice.accounts.enable('xd_alice')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])
  const first = await send(alice, 'sg_team', 'm1', 'committed')
  // The listed commitment no longer matches bob's copy (another key in the audit copy).
  server.groups.get('sg_team').versions[0].keyCommitment = new Uint8Array(32).fill(7)
  await assert.rejects(receive(bob, 'sg_team', first), MissingGroupKeyError)
})

test('a copy listed without its commitment is not used', { skip }, async () => {
  const { server, device } = await world()
  const alice = await device('alice', 'xd_alice')
  const bob = await device('bob', 'xd_bob')
  await alice.accounts.enable('xd_alice')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])
  const first = await send(alice, 'sg_team', 'm1', 'committed')
  // A server that drops the field: the list reads it as no bytes (key-api.ts).
  server.groups.get('sg_team').versions[0].keyCommitment = new Uint8Array()
  await assert.rejects(receive(bob, 'sg_team', first), MissingGroupKeyError)
})

test('a changed message, another message ID or an unknown device is refused', { skip }, async () => {
  const { server, device } = await world()
  const alice = await device('alice', 'xd_alice')
  const bob = await device('bob', 'xd_bob')
  await alice.accounts.enable('xd_alice')
  await bob.accounts.enable('xd_bob')
  server.setMembers('si_alice_bob', ['alice', 'bob'])
  const message = await send(alice, 'si_alice_bob', 'm1', 'hello')
  const envelope = JSON.parse(message.data)
  const changed = { ...envelope, ct: Buffer.from(Buffer.from(envelope.ct, 'base64').map((byte, index) => index ? byte : byte ^ 1)).toString('base64') }
  await assert.rejects(receive(bob, 'si_alice_bob', { ...message, data: JSON.stringify(changed) }), UnverifiedMessageError)
  await assert.rejects(receive(bob, 'si_alice_bob', { ...message, id: 'm2' }), UnverifiedMessageError)
  await assert.rejects(receive(bob, 'si_alice_bob', { ...message, data: JSON.stringify({ ...envelope, d: 'xd_unknown' }) }), UnverifiedMessageError)
  await assert.rejects(receive(bob, 'sg_other', message), UnverifiedMessageError)
  assert.equal(await receive(bob, 'si_alice_bob', message), 'hello')
})

test('the recovery code brings every conversation back on a new device', { skip }, async () => {
  const { server, device } = await world()
  const alice = await device('alice', 'xd_alice')
  const bob = await device('bob', 'xd_bob')
  await alice.accounts.enable('xd_alice')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])
  const message = await send(bob, 'sg_team', 'm1', 'before the new phone')
  const code = alice.account().recoveryCode

  const laptop = await device('alice', 'xd_laptop')
  await assert.rejects(laptop.accounts.restore('xd_laptop', 'wrong code'), { key: 'e2ee.recoveryCodeWrong' })
  await laptop.accounts.restore('xd_laptop', code)
  await laptop.groupKeys.fetchAll()
  assert.equal(await receive(laptop, 'sg_team', message), 'before the new phone')
  // Messages from the restored device verify for others.
  assert.equal(await receive(bob, 'sg_team', await send(laptop, 'sg_team', 'm2', 'from the laptop')), 'from the laptop')
})

test('revoking a device moves the account to a new key and every group to a new version', { skip }, async () => {
  const { server, device } = await world()
  const phone = await device('alice', 'xd_phone')
  const bob = await device('bob', 'xd_bob')
  await phone.accounts.enable('xd_phone')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])
  const before = await send(bob, 'sg_team', 'm1', 'old')
  const laptop = await device('alice', 'xd_laptop')
  await laptop.accounts.restore('xd_laptop', phone.account().recoveryCode)

  await phone.accounts.revoke('xd_laptop', account => phone.groupKeys.reshareToSelf(account))
  assert.equal((await server.api('alice').accountGet()).aeks.length, 2)
  const after = await send(bob, 'sg_team', 'm2', 'new')
  assert.equal(server.groups.get('sg_team').versions.length, 2, 'the new account key forces a new version')
  assert.equal(await receive(phone, 'sg_team', before), 'old')
  assert.equal(await receive(phone, 'sg_team', after), 'new')
  // The revoked device is refused by the server, and its old account key opens nothing new.
  await assert.rejects(receive(laptop, 'sg_team', after))
  // Its messages sent before the revocation still verify; nothing after does.
  assert.equal(server.groups.get('sg_team').versions.at(-1).members.find(member => member.userID === 'alice').aekVersion, 2)
})

test('a second device picks up the newer account key another device made', { skip }, async () => {
  const { server, device } = await world()
  const phone = await device('alice', 'xd_phone')
  const bob = await device('bob', 'xd_bob')
  const tablet = await device('bob', 'xd_tablet')
  await phone.accounts.enable('xd_phone')
  await bob.accounts.enable('xd_bob')
  await tablet.accounts.restore('xd_tablet', bob.account().recoveryCode)
  const spare = await device('bob', 'xd_spare')
  await spare.accounts.restore('xd_spare', bob.account().recoveryCode)
  server.setMembers('sg_team', ['alice', 'bob'])
  // Bob's phone revokes the spare: AEK v2. The tablet still holds only v1 until it refreshes.
  await bob.accounts.revoke('xd_spare', account => bob.groupKeys.reshareToSelf(account))
  const message = await send(phone, 'sg_team', 'm1', 'after rotation')
  assert.equal(await receive(tablet, 'sg_team', message), 'after rotation')
})

test('a member online brings the key in line with a member change before anyone sends', { skip }, async () => {
  const { server, device } = await world()
  const alice = await device('alice', 'xd_alice')
  const bob = await device('bob', 'xd_bob')
  const carol = await device('carol', 'xd_carol')
  for (const [member, id] of [[alice, 'xd_alice'], [bob, 'xd_bob'], [carol, 'xd_carol']])
    await member.accounts.enable(id)
  server.setMembers('sg_team', ['alice', 'bob', 'carol'])
  const first = await send(alice, 'sg_team', 'm1', 'before')

  // Carol is removed: bob, not the next sender, makes version 2 when he sees the change.
  server.setMembers('sg_team', ['alice', 'bob'])
  await bob.groupKeys.reconcile('sg_team')
  await bob.groupKeys.reconcile('sg_team')
  assert.equal(server.groups.get('sg_team').versions.length, 2, 'one new version, however often it runs')
  const during = await send(alice, 'sg_team', 'm2', 'while carol was out')
  await assert.rejects(receive(carol, 'sg_team', during), MissingGroupKeyError)

  // Carol is invited back by someone else: bob gives her both versions without a new one.
  server.setMembers('sg_team', ['alice', 'bob', 'carol'])
  await bob.groupKeys.reconcile('sg_team')
  await carol.groupKeys.refresh('sg_team')
  assert.equal(await receive(carol, 'sg_team', first), 'before')
  assert.equal(await receive(carol, 'sg_team', during), 'while carol was out')
  assert.equal(server.groups.get('sg_team').versions.length, 2)
})

test('after a reconnect a send reads the members again instead of a cached state', { skip }, async () => {
  const { server, device } = await world()
  const alice = await device('alice', 'xd_alice')
  const bob = await device('bob', 'xd_bob', 60 * 60 * 1000)
  const carol = await device('carol', 'xd_carol')
  for (const [member, id] of [[alice, 'xd_alice'], [bob, 'xd_bob'], [carol, 'xd_carol']])
    await member.accounts.enable(id)
  server.setMembers('sg_team', ['alice', 'bob', 'carol'])
  await send(bob, 'sg_team', 'm1', 'before')

  // Carol is removed while bob is offline: he misses the notice, alice moves the group on.
  server.setMembers('sg_team', ['alice', 'bob'])
  await alice.groupKeys.reconcile('sg_team')
  assert.equal(server.groups.get('sg_team').versions.length, 2)
  const stale = await send(bob, 'sg_team', 'm2', 'cached')
  assert.equal(await receive(carol, 'sg_team', stale), 'cached', 'the cached state still says version 1')

  bob.groupKeys.forgetStates()
  const after = await send(bob, 'sg_team', 'm3', 'after reconnect')
  await assert.rejects(receive(carol, 'sg_team', after), MissingGroupKeyError)
  assert.equal(await receive(alice, 'sg_team', after), 'after reconnect')
})

test('a reset account gets earlier messages back from a member, and its old devices stop counting', { skip }, async () => {
  const { server, device } = await world()
  const phone = await device('alice', 'xd_phone')
  const bob = await device('bob', 'xd_bob')
  await phone.accounts.enable('xd_phone')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])
  server.setMembers('si_alice_bob', ['alice', 'bob'])
  const mine = await send(phone, 'sg_team', 'm1', 'from the lost phone')
  const theirs = await send(bob, 'sg_team', 'm2', 'to alice')
  const direct = await send(bob, 'si_alice_bob', 'd1', 'just us')

  // The phone and its recovery code are gone. A wrong code changes nothing on the server, and the
  // retry uses the same new keys.
  const fresh = await device('alice', 'xd_fresh')
  server.reset.code = '246810'
  server.reset.until = mine.sentAt + 1
  await assert.rejects(fresh.accounts.reset('xd_fresh', { email: 'alice@example.test', code: '000000' }), error => error.code === 20006)
  const pending = fresh.account()
  assert.equal(pending.phase, 'reset')
  await fresh.accounts.reset('xd_fresh', { email: 'alice@example.test', code: '246810' })
  assert.equal(fresh.account().phase, 'active')
  assert.equal(fresh.account().recoveryCode, pending.recoveryCode)
  assert.equal(server.reset.runs, 1)
  assert.deepEqual((await server.api('alice').accountGet()).aeks.map(aek => aek.version), [2])

  // Bob, online, shares the earlier versions with the new key first, then moves to a new version.
  await bob.groupKeys.reconcile('sg_team')
  await bob.groupKeys.reconcile('si_alice_bob')
  assert.equal(server.groups.get('sg_team').versions.length, 2, 'a reset forces a new version')
  await fresh.groupKeys.fetchAll()
  assert.equal(await receive(fresh, 'sg_team', theirs), 'to alice')
  assert.equal(await receive(fresh, 'si_alice_bob', direct), 'just us')
  // What the lost phone signed before the reset still verifies; nothing it signs later does.
  assert.equal(await receive(fresh, 'sg_team', mine), 'from the lost phone')
  bob.groupKeys.forget()
  await assert.rejects(receive(bob, 'sg_team', { ...mine, sentAt: server.reset.until + 1 }), UnverifiedMessageError)
  // The new device sends to bob on the new version.
  assert.equal(await receive(bob, 'sg_team', await send(fresh, 'sg_team', 'm3', 'back')), 'back')
})

test('a send that must move to a new version waits until a reset member has the earlier ones', { skip }, async () => {
  const { server, device } = await world()
  const phone = await device('alice', 'xd_phone')
  const bob = await device('bob', 'xd_bob')
  await phone.accounts.enable('xd_phone')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])
  const earlier = await send(bob, 'sg_team', 'm1', 'before the reset')

  const fresh = await device('alice', 'xd_fresh')
  server.reset.code = '246810'
  server.reset.until = Date.now() + 10 ** 8
  await fresh.accounts.reset('xd_fresh', { email: 'alice@example.test', code: '246810' })

  // Sharing the earlier version fails: the send stops rather than moving on without alice.
  server.outage.addFailures = 1
  await assert.rejects(send(bob, 'sg_team', 'm2', 'lost?'), /connection lost/)
  assert.equal(server.groups.get('sg_team').versions.length, 1, 'no new version without the earlier copies')
  // The retry shares first, then moves to the new version; alice reads both.
  const later = await send(bob, 'sg_team', 'm2', 'after the reset')
  assert.equal(server.groups.get('sg_team').versions.length, 2)
  await fresh.groupKeys.fetchAll()
  assert.equal(await receive(fresh, 'sg_team', earlier), 'before the reset')
  assert.equal(await receive(fresh, 'sg_team', later), 'after the reset')
})

test('the device approves its pending sign-in with the signature the chat server checks', { skip }, async () => {
  const keys = await load()
  // The chat server's vector (pkg/protocol/chat/e2ee_certificate_test.go): seed 7s, token hash 9s.
  const signature = await keys.signSessionApproval(new Uint8Array(32).fill(7), 'alice', 'device-1', new Uint8Array(32).fill(9))
  assert.equal(Buffer.from(signature).toString('hex'), 'ac54ac03a1a97af57e4f83828efd3ec049e519006b55061e08e82a6d564c426e3bd8509f1291951bb204246184f40d0a5b62584febad9701bf69e337c2404c02')
  await assert.rejects(keys.signSessionApproval(new Uint8Array(32).fill(7), 'alice', 'device-1', new Uint8Array(31)), /Invalid/)
})

test('a member who joined later and leaves cannot read new messages either', { skip }, async () => {
  const { server, device } = await world()
  const alice = await device('alice', 'xd_alice')
  const bob = await device('bob', 'xd_bob')
  const carol = await device('carol', 'xd_carol')
  await alice.accounts.enable('xd_alice')
  await bob.accounts.enable('xd_bob')
  await carol.accounts.enable('xd_carol')
  server.setMembers('sg_team', ['alice', 'bob'])
  await send(alice, 'sg_team', 'm1', 'before carol')
  // Carol joins and gets version 1 (the history), no new version.
  server.setMembers('sg_team', ['alice', 'bob', 'carol'])
  const welcome = await send(alice, 'sg_team', 'm2', 'welcome')
  assert.equal(await receive(carol, 'sg_team', welcome), 'welcome')
  assert.equal(server.groups.get('sg_team').versions.length, 1)
  // Carol leaves: the next send makes version 2 without her.
  server.setMembers('sg_team', ['alice', 'bob'])
  const after = await send(bob, 'sg_team', 'm3', 'after carol left')
  assert.equal(server.groups.get('sg_team').versions.length, 2)
  assert.equal(await receive(alice, 'sg_team', after), 'after carol left')
  await assert.rejects(receive(carol, 'sg_team', after), MissingGroupKeyError)
})

// The desktop key vault makes the copies for others itself (vault.ts groups.create / groups.share);
// here a stand-in does what it does with the same server, and the page's keys refuse to seal for others.
test('with the vault making copies for others, members and a new member read everything as before', { skip }, async () => {
  const { keys, server, device } = await world()
  const calls = []
  const vaultGroups = {
    async create (conversationID, reason, version, members) {
      calls.push(['create', conversationID, version, [...members].sort()])
      const state = await server.api('alice').groupState('xd_desk', conversationID)
      const key = await keys.generateKey()
      const copies = []
      for (const member of state.members)
        copies.push({ conversationID, userID: member.userID, version, aekVersion: member.aek.version,
          wrap: await keys.wrapGroupKey(member.aek.public, conversationID, version, member.userID, member.aek.version, key) })
      const auditWrap = await keys.wrapGroupKey(state.auditPublic, conversationID, version, 'audit', state.auditKeyVersion, key)
      await server.api('alice').groupPut({ deviceID: 'xd_desk', conversationID, version, reason, auditKeyVersion: state.auditKeyVersion, auditWrap,
        keyCommitment: await groupKeyCommitment(sha256, key), copies })
      return key
    },
    async share (conversationID, members, versions) {
      calls.push(['share', conversationID, [...members].sort(), versions.map(([version]) => version)])
      const state = await server.api('alice').groupState('xd_desk', conversationID)
      const copies = []
      for (const member of state.members.filter(item => members.includes(item.userID) && state.missing.includes(item.userID)))
        for (const [version, key] of versions)
          copies.push({ conversationID, userID: member.userID, version, aekVersion: member.aek.version,
            wrap: await keys.wrapGroupKey(member.aek.public, conversationID, version, member.userID, member.aek.version, key) })
      await server.api('alice').groupAdd('xd_desk', conversationID, copies)
    },
  }
  const desk = await device('alice', 'xd_desk', 0, undefined, vaultGroups)
  const bob = await device('bob', 'xd_bob')
  const carol = await device('carol', 'xd_carol')
  await desk.accounts.enable('xd_desk')
  await bob.accounts.enable('xd_bob')
  server.setMembers('sg_team', ['alice', 'bob'])
  const first = await send(desk, 'sg_team', 'm1', 'before carol')
  assert.equal(await receive(bob, 'sg_team', first), 'before carol')
  assert.deepEqual(calls[0], ['create', 'sg_team', 1, ['alice', 'bob']])

  // Carol joins: the next send has the vault give her version 1, and the key stays the same.
  await carol.accounts.enable('xd_carol')
  server.setMembers('sg_team', ['alice', 'bob', 'carol'])
  await send(desk, 'sg_team', 'm2', 'welcome')
  assert.equal(server.groups.get('sg_team').versions.length, 1)
  assert.equal(await receive(carol, 'sg_team', first), 'before carol')
  assert.deepEqual(calls.find(call => call[0] === 'share'), ['share', 'sg_team', ['carol'], [1]])
})
