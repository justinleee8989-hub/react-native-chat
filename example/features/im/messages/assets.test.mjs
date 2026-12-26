import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { withI18n } from '../i18n/test-modules.mjs'

const exports = {}
runInNewContext(ts.transpileModule(readFileSync(new URL('./assets.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports, URL, Set, Map, Object, Error, RegExp, require: withI18n() })

const message = (id, sendTime, patch = {}) => ({
  clientMsgID: id,
  sendTime,
  status: 2,
  contentType: 101,
  textElem: { content: `see https://example.com/${id}` },
  ...patch,
})

const attachment = (kind, name, size = 0) => ({ kind, name, size, url: `https://cdn.example/${name}.bin`, key: 'k', noncePrefix: 'n', mime: 'application/octet-stream', width: 0, height: 0, duration: 0 })

test('extracts encrypted photos and files, and links from decrypted and edited text, excluding the rest', () => {
  const messages = [
    message('photo', 5, { contentType: 105, encryptedText: true, encryptedAttachment: attachment('image', 'photo.png', 20), fileElem: { fileName: 'photo.png' } }),
    message('file', 4, { contentType: 105, encryptedText: true, encryptedAttachment: attachment('file', 'a.pdf', 12), fileElem: { fileName: 'a.pdf' } }),
    message('video', 4, { contentType: 105, encryptedText: true, encryptedAttachment: attachment('video', 'v.mp4') }),
    message('voice', 4, { contentType: 105, encryptedText: true, encryptedAttachment: attachment('voice', 'v.m4a') }),
    // Ciphertext, as the server keeps every message: nothing to show.
    message('sealed', 3, { contentType: 110, customElem: { data: 'cipher' }, textElem: undefined }),
    message('unopened', 3, { contentType: 105, encryptedUnavailable: true, encryptedAttachment: attachment('image', 'x.png') }),
    message('edited', 2, { encryptedText: true, textElem: { content: 'old body' } }),
    message('unsafe', 1, { encryptedText: true, textElem: { content: 'https://example.com https://example.com.evil.test javascript:alert(1)' } }),
    message('revoked', 9, { contentType: 2101, notificationElem: { detail: '{}' }, textElem: { content: 'https://no.test' } }),
    message('system', 10, { contentType: 1501, status: 2, textElem: { content: 'https://no.test' } }),
    message('pending', 11, { status: 1, textElem: { content: 'https://no.test' } }),
  ]
  const assets = exports.extractAssets(messages, {
    edited: { text: 'new text https://edited.example/path', revision: 1 },
  })
  assert.deepEqual(JSON.parse(JSON.stringify(assets.map(item => [item.kind, item.messageID]))), [
    ['image', 'photo'], ['file', 'file'], ['link', 'edited'], ['link', 'unsafe'], ['link', 'unsafe'],
  ])
  assert.equal(assets[0].media.name, 'photo.png')
  assert.equal(assets[0].title, 'photo.png')
  assert.equal(assets[0].uri, undefined)
  assert.equal(assets[1].media.name, 'a.pdf')
  assert.equal(assets[1].size, 12)
  assert.equal(assets[2].uri, 'https://edited.example/path')
  assert.equal(assets[3].uri, 'https://example.com/')
})

test('an encrypted edit is opened before its links are read, and one that does not open keeps the text', async () => {
  const opened = []
  const pager = exports.createAssetsPager({
    history: async () => ({ messageList: [
      message('sealed', 2, { encryptedText: true, textElem: { content: 'stale https://stale.example' } }),
      message('broken', 1, { encryptedText: true, textElem: { content: 'kept https://kept.example' } }),
    ], isEnd: true }),
    project: async () => ({
      sealed: { cipher: 'c1', editedAt: 7, revision: 1 },
      broken: { cipher: 'c2', editedAt: 8, revision: 1 },
    }),
    openEdit: async (id, source, sealed, at) => {
      opened.push([id, source.clientMsgID, sealed, at])
      return sealed === 'c1' ? 'now https://current.example' : undefined
    },
    isCurrent: () => true,
  })
  const result = await pager.loadNext('chat')
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [['chat', 'sealed', 'c1', 7], ['chat', 'broken', 'c2', 8]])
  assert.deepEqual(JSON.parse(JSON.stringify(result.assets.map(asset => asset.uri))), ['https://current.example/', 'https://kept.example/'])
})

test('reads on from the SDK cursor, which counts rows that could not be opened', async () => {
  const calls = []
  const pager = exports.createAssetsPager({
    history: async (_id, cursor) => {
      calls.push(cursor)
      return calls.length === 1
        ? { messageList: [message('shown', 20)], isEnd: false, cursor: 'oldest-read' }
        : { messageList: [message('older', 5)], isEnd: true }
    },
    project: async () => ({}),
    isCurrent: () => true,
  })
  await pager.loadNext('chat')
  await pager.loadNext('chat')
  assert.deepEqual(calls, ['', 'oldest-read'])
})

test('page cursor uses chronological minimum regardless of SDK response ordering and deduplicates overlaps', async () => {
  const calls = []
  const pages = [
    { messageList: [message('new', 30), message('old', 10), message('middle', 20)], isEnd: false },
    { messageList: [message('old', 10), message('older', 5)], isEnd: true },
  ]
  const pager = exports.createAssetsPager({
    history: async (_id, cursor) => {
      calls.push(cursor)
      return pages[calls.length - 1]
    },
    project: async () => ({}),
    isCurrent: () => true,
  })
  const first = await pager.loadNext('conversation')
  const second = await pager.loadNext('conversation')
  assert.deepEqual(calls, ['', 'old'])
  assert.equal(first.done, false)
  assert.equal(first.assets.length, 3)
  assert.equal(second.done, true)
  assert.equal(second.assets.length, 1)
  assert.equal(second.assets[0].messageID, 'older')
})

test('projection is fetched for each successful text page and supplies edited link content', async () => {
  const calls = []
  const pager = exports.createAssetsPager({
    history: async (_id, cursor) => cursor
      ? { messageList: [], isEnd: true }
      : { messageList: [message('edit', 1, { textElem: { content: 'stale' } })], isEnd: true },
    project: async (id, ids) => {
      calls.push([id, ids])
      return { edit: { text: 'now https://current.example', revision: 2 } }
    },
    isCurrent: () => true,
  })
  const result = await pager.loadNext('chat')
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['chat', ['edit']]])
  assert.deepEqual(JSON.parse(JSON.stringify(result.assets.map(asset => asset.uri))), ['https://current.example/'])
})

test('stale pages are discarded and repeated cursors fail instead of looping forever', async () => {
  let active = true
  const stale = exports.createAssetsPager({
    history: async () => {
      active = false
      return { messageList: [message('stale', 1)], isEnd: false }
    },
    project: async () => ({}),
    isCurrent: () => active,
  })
  await assert.rejects(stale.loadNext('chat'), /登录或页面已变化/)

  const stuck = exports.createAssetsPager({
    history: async () => ({ messageList: [message('same', 1)], isEnd: false }),
    project: async () => ({}),
    isCurrent: () => true,
  })
  await stuck.loadNext('chat')
  await assert.rejects(stuck.loadNext('chat'), /历史消息加载失败/)
})

test('without chat server\'s edits the page still shows what is on this device, and reads on', async () => {
  const calls = []
  const pager = exports.createAssetsPager({
    history: async (_id, cursor) => {
      calls.push(cursor)
      return cursor
        ? { messageList: [message('older', 1, { encryptedText: true, textElem: { content: 'https://older.example' } })], isEnd: true }
        : { messageList: [message('sealed', 2, { encryptedText: true, textElem: { content: 'first https://first.example' } })], isEnd: false }
    },
    project: async () => {
      throw new Error('projection unavailable')
    },
    openEdit: async () => {
      throw new Error('should not be asked without an edit')
    },
    isCurrent: () => true,
  })
  const first = await pager.loadNext('chat')
  assert.deepEqual(JSON.parse(JSON.stringify(first.assets.map(asset => asset.uri))), ['https://first.example/'])
  const next = await pager.loadNext('chat')
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), ['', 'sealed'])
  assert.deepEqual(JSON.parse(JSON.stringify(next.assets.map(asset => asset.uri))), ['https://older.example/'])
})

test('an edit that fails to open keeps the message\'s own links instead of failing the page', async () => {
  const pager = exports.createAssetsPager({
    history: async () => ({ messageList: [message('sealed', 1, { encryptedText: true, textElem: { content: 'kept https://kept.example' } })], isEnd: true }),
    project: async () => ({ sealed: { cipher: 'c', editedAt: 3, revision: 1 } }),
    openEdit: async () => {
      throw new Error('keys unavailable')
    },
    isCurrent: () => true,
  })
  const result = await pager.loadNext('chat')
  assert.deepEqual(JSON.parse(JSON.stringify(result.assets.map(asset => asset.uri))), ['https://kept.example/'])
})

test('an account change while projected extras are loading rejects the old page without advancing', async () => {
  let active = true
  let projectionDone
  const projection = new Promise(resolve => { projectionDone = resolve })
  const cursors = []
  const pager = exports.createAssetsPager({
    history: async (_id, cursor) => {
      cursors.push(cursor)
      return { messageList: [message('old', 1)], isEnd: false }
    },
    project: async () => {
      await projection
      return {}
    },
    isCurrent: () => active,
  })
  const pending = pager.loadNext('chat')
  await new Promise(resolve => setImmediate(resolve))
  active = false
  projectionDone()
  await assert.rejects(pending, /登录或页面已变化/)
  assert.deepEqual(JSON.parse(JSON.stringify(cursors)), [''])
})

test('edits that do not come in time are not waited for, on that page or the next', async () => {
  let asked = 0
  const pager = exports.createAssetsPager({
    history: async (_id, cursor) => cursor
      ? { messageList: [message('older', 1, { encryptedText: true, textElem: { content: 'https://older.example' } })], isEnd: true }
      : { messageList: [message('first', 2, { encryptedText: true, textElem: { content: 'https://first.example' } })], isEnd: false },
    // Offline the read hangs (2026-12-12).
    project: () => {
      asked++
      return new Promise(() => {})
    },
    openEdit: async () => undefined,
    isCurrent: () => true,
    delay: async () => {},
  })
  const first = await pager.loadNext('chat')
  assert.deepEqual(JSON.parse(JSON.stringify(first.assets.map(asset => asset.uri))), ['https://first.example/'])
  const next = await pager.loadNext('chat')
  assert.deepEqual(JSON.parse(JSON.stringify(next.assets.map(asset => asset.uri))), ['https://older.example/'])
  assert.equal(asked, 1)
})

test('known to be offline, the page does not ask for the edits at all', async () => {
  let asked = 0
  const pager = exports.createAssetsPager({
    history: async () => ({ messageList: [message('first', 2, { encryptedText: true, textElem: { content: 'https://first.example' } })], isEnd: true }),
    project: async () => {
      asked++
      return {}
    },
    openEdit: async () => undefined,
    isCurrent: () => true,
    offline: () => true,
  })
  const first = await pager.loadNext('chat')
  assert.deepEqual(JSON.parse(JSON.stringify(first.assets.map(asset => asset.uri))), ['https://first.example/'])
  assert.equal(asked, 0)
})

test('a file message opens only a web address or the copy this device made of a file it sent', () => {
  const { productFileURL } = exports
  const roots = ['file:///cache/openim-', 'blob:https://app.test/']
  assert.equal(productFileURL('https://files.test/a.pdf', []), 'https://files.test/a.pdf')
  assert.equal(productFileURL('file:///cache/openim-1-a.pdf', roots), 'file:///cache/openim-1-a.pdf')
  assert.equal(productFileURL('blob:https://app.test/0f9e', roots), 'blob:https://app.test/0f9e')
  assert.equal(productFileURL('file:///cache/openim-2-%E5%90%88%E5%90%8C%20v2.pdf', roots), 'file:///cache/openim-2-%E5%90%88%E5%90%8C%20v2.pdf')
  // A local path a sender wrote: the app's own files, another app's content, another page's blob.
  for (const link of ['file:///cache/openim-1-a.pdf', 'file:///data/user/0/app/files/keys.db', 'content://media/1', 'blob:https://evil.test/1'])
    assert.equal(productFileURL(link, []), undefined)
  for (const link of ['file:///data/user/0/app/files/keys.db', 'content://media/1', 'blob:https://evil.test/1',
    'file:///cache/openim-/../files/keys.db', 'file:///cache/openim-/%2E%2E/files/keys.db', 'file:///cache/openim-/.%2e/keys.db',
    'file:///cache/openim-/./x', 'file:///cache/openim-\\..\\keys.db', 'file:///cache/openim-/%5C..%5Ckeys.db', 'file:///cache/openim-%E0'])
    assert.equal(productFileURL(link, roots), undefined)
  for (const link of ['tel:123', 'sms:123', 'xim://chats/people/a', 'intent://x#Intent;end', 'javascript:alert(1)', '', undefined])
    assert.equal(productFileURL(link, roots), undefined)
})
