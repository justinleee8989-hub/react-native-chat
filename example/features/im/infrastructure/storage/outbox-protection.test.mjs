import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as messageProtection from '../../e2ee/protected-message.ts'
import { withI18n } from '../../i18n/test-modules.mjs'
import * as batchProtection from './outbox-protection.ts'

function fixture (name) {
  const writes = []
  const openings = []
  const exports = {}
  const storage = { setItem: (key, value) => { writes.push([key, value]); return Promise.resolve() } }
  const source = readFileSync(new URL(name, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  runInNewContext(code, {
    exports,
    localStorage: storage,
    indexedDB: { open: () => { const request = {}; openings.push(request); return request } },
    require: withI18n(name => {
      if (name === '@react-native-async-storage/async-storage') return { __esModule: true, default: storage }
      if (name === 'expo-file-system') return {}
      if (name === '../../e2ee/protected-message.ts') return messageProtection
      if (name === './outbox-protection.ts') return batchProtection
      throw new Error(`Unexpected dependency ${name}`)
    }),
  })
  return { ...exports, writes, openings }
}

const blocked = error => error.key === 'e2ee.messageUnsupported'
const batch = () => ({ id: 'batch', scope: 'scope', conversationID: 'chat', epoch: 1, status: 'ready', cancelled: false, items: [] })

test('both ordinary message stores reject protected drafts and protected nested replies', async () => {
  for (const name of ['./message-outbox.ts', './message-outbox.web.ts']) {
    const h = fixture(name)
    for (const message of [
      { encryptedText: true },
      { protectedUpload: { uri: 'private:file' } },
      { quoteElem: { quoteMessage: { encryptedText: true } } },
    ])
      await assert.rejects(h.messageOutbox.save('scope', { conversationID: 'chat', message }), blocked)
    assert.deepEqual(h.writes, [])
  }
})

test('both attachment stores reject protection flags, reply snapshots and prepared protected payloads before accessing storage', async () => {
  for (const name of ['./attachment-outbox.ts', './attachment-outbox.web.ts']) {
    const h = fixture(name)
    for (const value of [
      { ...batch(), requiresProtection: true },
      { ...batch(), reply: { encryptedText: true } },
      { ...batch(), items: [{ kind: 'media', status: 'ready', prepared: { protectedUpload: { uri: 'private:file' } } }] },
    ])
      await assert.rejects(h.attachmentOutbox.save('scope', value), blocked)
    assert.deepEqual(h.writes, [])
    assert.deepEqual(h.openings, [])
  }
})

test('a batch becoming protected while IndexedDB opens is rejected before object-store put', async () => {
  const h = fixture('./attachment-outbox.web.ts')
  const value = batch()
  const saving = h.attachmentOutbox.save('scope', value)
  const rejected = assert.rejects(saving, blocked)
  assert.equal(h.openings.length, 1)
  value.requiresProtection = true
  let puts = 0
  let closes = 0
  const opening = h.openings[0]
  opening.result = {
    transaction: () => ({ objectStore: () => ({ put: () => { puts++; return {} } }) }),
    close: () => { closes++ },
  }
  opening.onsuccess()
  await rejected
  assert.equal(puts, 0)
  assert.equal(closes, 1)
})

test('ordinary message stores still serialize their existing account-scoped records', async () => {
  for (const name of ['./message-outbox.ts', './message-outbox.web.ts']) {
    const h = fixture(name)
    const held = { conversationID: 'chat', message: { clientMsgID: 'ordinary', textElem: { content: 'ordinary text' } } }
    await h.messageOutbox.save('server/account', held)
    assert.equal(h.writes.length, 1)
    assert.match(h.writes[0][0], /server%2Faccount/)
    assert.deepEqual(JSON.parse(h.writes[0][1]), held)
  }
})

test('ordinary native attachment records remain compatible', async () => {
  const h = fixture('./attachment-outbox.ts')
  const value = { ...batch(), items: [{ kind: 'caption', status: 'ready', prepared: { clientMsgID: 'caption', textElem: { content: 'ordinary' } } }] }
  await h.attachmentOutbox.save('scope', value)
  assert.equal(h.writes.length, 1)
  assert.deepEqual(JSON.parse(h.writes[0][1]), value)
})
