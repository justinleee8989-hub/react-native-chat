import * as encryptionSync from '../application/encryption-sync.ts'
import * as unavailableRetry from '../application/unavailable-retry.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as composerExports from './composer.ts'
import * as protectionExports from '../e2ee/protected-message.ts'
import * as encryptedProjectionExports from '../e2ee/message-projection.ts'
import { withI18n } from '../i18n/test-modules.mjs'
const exports = {}
// The send timers messaging starts, run by hand: `{ action, ms }`.
const timers = new Set()
const projectionExports = {}
runInNewContext(ts.transpileModule(readFileSync(new URL('./projection.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: projectionExports, Set, Object, require: withI18n(() => ({ batchMessageIDs: () => [], messageExtras: async () => ({}) })) })
const batchExports = {}
runInNewContext(ts.transpileModule(readFileSync(new URL('./attachment-batch.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: batchExports, Map, Set, Error, Promise, String, require: withI18n(path => { if (path.includes('protected-message')) return protectionExports; throw new Error(`Unexpected dependency ${path}`) }) })
runInNewContext(ts.transpileModule(readFileSync(new URL('../application/messaging.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports, Set, Map, Error, setTimeout: (action, ms) => { const timer = { action, ms }; timers.add(timer); return timer }, clearTimeout: timer => timers.delete(timer), require: withI18n(path => path.includes('protected-message') ? protectionExports : path.includes('message-projection') ? encryptedProjectionExports : path.includes('connection-status') ? { offlineStatus: 'offline' } : path.includes('attachment-batch') ? batchExports : path.includes('composer') ? composerExports : projectionExports) })
function setup () {
  const original = { clientMsgID: 'one', status: 2, sendID: 'me', contentType: 101 }
  const runtime = { touchMessageCache: () => {}, pruneMessageCache: () => {}, generation: 1, historyRevision: {}, state: { config: { api: 'https://api', ws: 'wss://ws' }, session: { userID: 'me' }, conversations: [{ conversationID: 'chat' }], messages: { chat: [original] } }, addMessages: (_id, list) => { const map = new Map(runtime.state.messages.chat.map(item => [item.clientMsgID, item])); list.forEach(item => map.set(item.clientMsgID, item)); runtime.state.messages.chat = [...map.values()]; runtime.listeners.forEach(listener => listener()) }, mergeConversations: list => { runtime.state.conversations = list }, update: patch => { runtime.state = { ...runtime.state, ...patch }; runtime.listeners.forEach(listener => listener()) }, reportError: () => {}, reportSyncError: () => {}, reportSendError: () => {}, sendSucceeded: () => {}, subscribe: listener => { runtime.listeners.add(listener); return () => runtime.listeners.delete(listener) }, listeners: new Set() }
  const calls = []
  const client = { stageProtectedMessage: async () => {}, createMedia: async () => ({ clientMsgID: 'media', contentType: 102 }), createText: async text => ({ clientMsgID: 'caption', text, contentType: 101 }), createQuote: async (text, message) => { calls.push(['quote', text, message]); return { ...message, clientMsgID: 'new' } }, createForward: async message => ({ ...message, clientMsgID: 'forward' }), send: async message => ({ ...message, status: 2 }), revoke: async (...args) => calls.push(args), history: async (_id, cursor) => { calls.push(['history', cursor]); return { messageList: [original], isEnd: true } } }
  const projection = { load: async (_id, ids) => { calls.push(['projection', ids]); return {} } }
  return { ...exports.createMessaging(runtime, client, undefined, projection), runtime, original, calls, client }
}
test('quote sends original SDK message, not a lossy bubble projection', async () => {
  const h = setup()
  await h.sendQuote('chat', 'answer', 'one')
  const quote = h.calls.find(call => call[0] === 'quote')
  assert.equal(quote[1], 'answer')
  assert.equal(quote[2].clientMsgID, h.original.clientMsgID)
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'new').clientMsgID, 'new')
})
test('forward creates a new SDK message and revoke changes display after server success', async () => {
  const h = setup()
  await h.forwardMessage('chat', h.original, 'chat')
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'forward').clientMsgID, 'forward')
  await h.revokeMessage('chat', 'forward')
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'forward').contentType, 2101)
})
test('search scans synced candidates and matches projected edited text', async () => {
  const h = setup()
  const old = { ...h.original, sendTime: 10, textElem: { content: 'old body' } }
  const newer = { ...h.original, clientMsgID: 'newer', sendTime: 20, textElem: { content: 'another' } }
  const pages = [
    { messageList: [old, newer], isEnd: false },
    { messageList: [{ ...h.original, clientMsgID: 'tail', sendTime: 5, textElem: { content: 'tail' } }], isEnd: true },
  ]
  let index = 0
  h.client.history = async (_id, cursor) => { h.calls.push(['history', cursor]); return pages[index++] }
  const projected = { text: 'hello revised', editedAt: 123, reactions: {}, revision: 1 }
  h.calls.length = 0
  const result = await exports.createMessaging(h.runtime, h.client, undefined, { load: async (_id, ids) => {
    h.calls.push(['projection', ids]); return { [old.clientMsgID]: projected }
  } }).searchMessages('chat', ' hello ', 1)
  assert.equal(result.total, 1)
  assert.equal(result.messages[0].clientMsgID, old.clientMsgID)
  assert.equal(result.messages[0].textElem.content, 'old body')
  assert.equal(result.messages[0].projection.text, 'hello revised')
  assert.deepEqual(h.calls.filter(call => call[0] === 'history').map(call => call[1]), ['', 'one'])
  const descendingPages = [{ messageList: [newer, old], isEnd: false }, pages[1]]
  let descendingIndex = 0
  h.client.history = async (_id, cursor) => { h.calls.push(['descending', cursor]); return descendingPages[descendingIndex++] }
  await exports.createMessaging(h.runtime, h.client, undefined, { load: async () => ({ [old.clientMsgID]: projected }) }).searchMessages('chat', 'hello', 1)
  assert.deepEqual(h.calls.filter(call => call[0] === 'descending').map(call => call[1]), ['', 'one'])
})

test('quotes and forwards use projected content without mutating the SDK source', async () => {
  const h = setup()
  h.original.textElem = { content: 'before edit' }
  const projection = { text: 'after edit', editedAt: 123, reactions: {}, revision: 1 }
  h.client.createQuote = async (_text, source) => { h.calls.push(['quoteSource', source]); return { clientMsgID: 'quote', status: 2 } }
  h.client.createForward = async source => { h.calls.push(['forwardSource', source]); return { clientMsgID: 'forward', status: 2 } }
  const service = { load: async () => ({ one: projection }) }
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, service)
  await messaging.sendQuote('chat', 'response', 'one')
  await messaging.forwardMessage('chat', h.original, 'chat')
  const quoteSource = h.calls.find(call => call[0] === 'quoteSource')[1]
  const forwardSource = h.calls.find(call => call[0] === 'forwardSource')[1]
  assert.equal(quoteSource.textElem.content, 'after edit')
  assert.equal(forwardSource.textElem.content, 'after edit')
  assert.equal('projection' in quoteSource, false)
  assert.equal(h.original.textElem.content, 'before edit')
})

test('a media send failure rejects the batch once all of it is tried, the caption still sent', async () => {
  const h = setup()
  h.client.send = async message => {
    h.calls.push(['send', message.clientMsgID])
    if (message.clientMsgID === 'media') throw new Error('upload failed')
    return { ...message, status: 2 }
  }
  const messaging = exports.createMessaging(h.runtime, h.client)
  await assert.rejects(messaging.sendAttachmentBatchChecked('chat', [{ type: 'file', uri: '/tmp/file' }], 'caption'), /upload failed/)
  assert.deepEqual(h.calls.filter(call => call[0] === 'send').map(call => call[1]), ['media', 'caption'])
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'media').status, 3)
})

test('caption failure is reported even after selected media was sent', async () => {
  const h = setup()
  h.client.send = async message => {
    h.calls.push(['send', message.clientMsgID])
    if (message.clientMsgID === 'caption') throw new Error('caption failed')
    return { ...message, status: 2 }
  }
  const messaging = exports.createMessaging(h.runtime, h.client)
  await assert.rejects(messaging.sendAttachmentBatchChecked('chat', [{ type: 'file', uri: '/tmp/file' }], 'caption'), /caption failed/)
  assert.deepEqual(h.calls.filter(call => call[0] === 'send').map(call => call[1]), ['media', 'caption'])
})

test('ensureMessageLoaded pages older history without marking it read', async () => {
  const h = setup()
  h.runtime.state.messages.chat = []
  const recent = { ...h.original, clientMsgID: 'recent', sendTime: 20 }
  const target = { ...h.original, clientMsgID: 'target', sendTime: 10 }
  const pages = [
    { messageList: [recent], isEnd: false },
    { messageList: [target], isEnd: true },
  ]
  let index = 0
  h.client.history = async (_id, cursor) => { h.calls.push(['history', cursor]); return pages[index++] }
  h.runtime.update = patch => { h.runtime.state = { ...h.runtime.state, ...patch } }
  await h.ensureMessageLoaded('chat', 'target')
  assert.deepEqual(h.calls.filter(call => call[0] === 'history').map(call => call[1]), ['', 'recent'])
  assert.equal(h.calls.some(call => call[0] === 'read'), false)
  assert.ok(h.runtime.state.messages.chat.some(item => item.clientMsgID === 'target'))
})

// Found in the oldest page read, the jump would land at the top of the list, which then reads the
// page above by itself just after it; in a browser that page once pushed the message out of sight.
test('ensureMessageLoaded reads one page above a message found at the top of what it read', async () => {
  const h = setup()
  h.runtime.state.messages.chat = []
  h.runtime.update = patch => { h.runtime.state = { ...h.runtime.state, ...patch } }
  const pages = {
    '': { messageList: [{ ...h.original, clientMsgID: 'target', sendTime: 10 }], isEnd: false },
    target: { messageList: [{ ...h.original, clientMsgID: 'older', sendTime: 5 }], isEnd: false },
  }
  const reads = []
  h.client.history = async (_id, cursor) => { reads.push(cursor); return pages[cursor] }
  await h.ensureMessageLoaded('chat', 'target')
  assert.deepEqual(reads, ['', 'target'])
  assert.ok(h.runtime.state.messages.chat.some(item => item.clientMsgID === 'older'))
})

test('ensureMessageLoaded still finds the message when the page above it fails', async () => {
  const h = setup()
  h.runtime.state.messages.chat = []
  h.runtime.update = patch => { h.runtime.state = { ...h.runtime.state, ...patch } }
  const reads = []
  h.client.history = async (_id, cursor) => {
    reads.push(cursor)
    if (cursor)
      throw new Error('page above failed')
    return { messageList: [{ ...h.original, clientMsgID: 'target', sendTime: 10 }], isEnd: false }
  }
  await h.ensureMessageLoaded('chat', 'target')
  assert.deepEqual(reads, ['', 'target'])
})

test('ensureMessageLoaded stops when the page asking has closed, without reading on', async () => {
  const h = setup()
  h.runtime.state.messages.chat = []
  let open = true
  h.client.history = async (_id, cursor) => {
    h.calls.push(['history', cursor])
    open = false
    return { messageList: [{ ...h.original, clientMsgID: 'recent', sendTime: 20 }], isEnd: false }
  }
  h.runtime.update = patch => { h.runtime.state = { ...h.runtime.state, ...patch } }
  await assert.rejects(h.ensureMessageLoaded('chat', 'target', () => open), /页面或会话已变化/)
  assert.deepEqual(h.calls.filter(call => call[0] === 'history').map(call => call[1]), [''])
})

test('concurrent history waiters receive the original page failure', async () => {
  const h = setup()
  let rejectHistory
  h.client.history = () => new Promise((_resolve, reject) => { rejectHistory = reject })
  const first = h.loadHistory('chat')
  const second = h.ensureMessageLoaded('chat', 'missing')
  await new Promise(resolve => setImmediate(resolve))
  rejectHistory(new Error('history offline'))
  await assert.rejects(first, /history offline/)
  await assert.rejects(second, /history offline/)
})

test('preview projection failure does not fail refresh, keeps the edited preview, and is not said', async () => {
  const h = setup()
  const raw = { clientMsgID: 'latest', status: 2, contentType: 101, textElem: { content: 'raw' } }
  const oldProjection = { ...raw, projection: { text: 'edited', revision: 1 } }
  h.runtime.state.conversations = [{ conversationID: 'chat', latestMsg: JSON.stringify(oldProjection) }]
  h.client.conversations = async () => [{ conversationID: 'chat', latestMsg: JSON.stringify(raw) }]
  const reported = []
  h.runtime.reportError = error => reported.push(error.message)
  h.runtime.reportSyncError = error => reported.push(error.message)
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, { load: async () => { throw new Error('offline') } })
  await messaging.refresh()
  await messaging.refresh()
  assert.equal(JSON.parse(h.runtime.state.conversations[0].latestMsg).projection.text, 'edited')
  // The user can do nothing about it, and the next refresh fetches the edits.
  assert.deepEqual(reported, [])
})

test('failed forwards reject so recipient picker does not report success', async () => {
  const h = setup()
  h.client.send = async () => { throw new Error('offline') }
  await assert.rejects(h.forwardMessage('chat', h.original, 'chat'), /转发失败/)
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'forward').status, 3)
})

test('clearing history invalidates pending results and permits a new request', async () => {
  const h = setup()
  h.runtime.historyRevision = {}
  h.runtime.update = patch => Object.assign(h.runtime.state, patch)
  const resolves = []
  h.client.history = () => new Promise(resolve => resolves.push(resolve))
  const old = h.loadHistory('chat')
  h.runtime.historyRevision.chat = 1
  h.runtime.state.messages.chat = []
  const fresh = h.loadHistory('chat')
  assert.equal(resolves.length, 2)
  resolves[0]({ messageList: [h.original], isEnd: false })
  await old
  assert.equal(h.runtime.state.messages.chat.length, 0)
  resolves[1]({ messageList: [], isEnd: true })
  await fresh
  assert.equal(h.runtime.state.historyEnd.chat, true)
})

test('quote failures reject so the composer retains its draft', async () => {
  const h = setup()
  h.client.send = async () => { throw new Error('offline') }
  await assert.rejects(h.sendQuote('chat', 'draft answer', 'one'), /offline/)
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'new').status, 3)
})

test('attachment batch sends the items after a failed one, and retries that one with the same prepared message', async () => {
  let attempts = 0
  let creates = 0
  const sent = []
  const manager = batchExports.createAttachmentBatchManager({
    getEpoch: () => 4,
    createMedia: async media => ({ clientMsgID: `prepared-${++creates}`, media }),
    createText: async text => ({ clientMsgID: `caption-${text}`, text }),
    send: async (_conversationID, message) => {
      attempts++
      if (attempts === 1) throw new Error('temporary send failure')
      sent.push(message.clientMsgID)
    },
  })
  const batch = manager.create('chat', [{ uri: 'a' }, { uri: 'b' }], 'caption')
  await assert.rejects(manager.run(batch.id), /temporary send failure/)
  assert.deepEqual(manager.get(batch.id).items.map(item => item.status), ['failed', 'sent', 'sent'])
  assert.equal(manager.get(batch.id).status, 'failed')
  assert.equal(manager.get(batch.id).items[0].prepared.clientMsgID, 'prepared-1')
  assert.equal(manager.get(batch.id).items[0].media, undefined)
  await manager.run(batch.id)
  assert.deepEqual(sent, ['prepared-2', 'caption-caption', 'prepared-1'])
  assert.equal(creates, 2)
  assert.deepEqual(manager.get(batch.id).items.map(item => item.status), ['sent', 'sent', 'sent'])
})

test('attachment batch retries failed media preparation with a newly created message', async () => {
  let attempts = 0
  let creates = 0
  const manager = batchExports.createAttachmentBatchManager({
    getEpoch: () => 1,
    createMedia: async () => {
      if (++attempts === 1) throw new Error('picker asset expired')
      return { clientMsgID: `prepared-${++creates}` }
    },
    createText: async text => ({ clientMsgID: 'caption', text }),
    send: async () => {},
  })
  const batch = manager.create('chat', [{ uri: 'a' }])
  await assert.rejects(manager.run(batch.id), /picker asset expired/)
  await manager.run(batch.id)
  assert.equal(creates, 1)
  assert.equal(manager.get(batch.id).items[0].status, 'sent')
  assert.equal(manager.get(batch.id).items[0].prepared, undefined)
})

test('attachment batch refuses continuation after the login generation changes', async () => {
  let epoch = 1
  const sent = []
  const manager = batchExports.createAttachmentBatchManager({
    getEpoch: () => epoch,
    createMedia: async media => ({ clientMsgID: media.uri }),
    createText: async () => ({ clientMsgID: 'caption' }),
    send: async (_conversationID, message) => { sent.push(message.clientMsgID); epoch = 2 },
  })
  const batch = manager.create('chat', [{ uri: 'account-one-media' }, { uri: 'next' }])
  await assert.rejects(manager.run(batch.id), /登录已改变/)
  assert.deepEqual(sent, ['account-one-media'])
  assert.deepEqual(manager.get(batch.id).items.map(item => item.status), ['sent', 'queued'])
})

test('cancelled attachment batch does not send remaining media or caption', async () => {
  const sent = []
  const manager = batchExports.createAttachmentBatchManager({
    getEpoch: () => 1,
    createMedia: async media => ({ clientMsgID: media.uri }),
    createText: async text => ({ clientMsgID: 'caption', text }),
    send: async (_conversationID, message) => { sent.push(message.clientMsgID) },
  })
  const batch = manager.create('chat', [{ uri: 'first' }, { uri: 'second' }], 'caption')
  manager.cancel(batch.id)
  await assert.rejects(manager.run(batch.id), /已取消/)
  assert.deepEqual(sent, [])
})

test('concurrent attachment batch retry taps share one in-flight send', async () => {
  let finish
  let sends = 0
  const manager = batchExports.createAttachmentBatchManager({
    getEpoch: () => 1,
    createMedia: async () => ({ clientMsgID: 'stable-id' }),
    createText: async text => ({ clientMsgID: 'caption', text }),
    send: async () => {
      sends++
      await new Promise(resolve => { finish = resolve })
    },
  })
  const batch = manager.create('chat', [{ uri: 'a' }])
  const first = manager.run(batch.id)
  const duplicate = manager.run(batch.id)
  assert.equal(first, duplicate)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(sends, 1)
  finish()
  await Promise.all([first, duplicate])
  await manager.run(batch.id)
  assert.equal(sends, 1)
})

test('attachment created for an old account is never sent after account switch', async () => {
  let epoch = 1
  let finishCreate
  let sends = 0
  const manager = batchExports.createAttachmentBatchManager({
    getEpoch: () => epoch,
    createMedia: () => new Promise(resolve => { finishCreate = resolve }),
    createText: async text => ({ clientMsgID: 'caption', text }),
    send: async () => { sends++ },
  })
  const batch = manager.create('chat', [{ uri: 'old-account-uri' }])
  const running = manager.run(batch.id)
  await Promise.resolve()
  epoch = 2
  finishCreate({ clientMsgID: 'old-account-message' })
  await assert.rejects(running, /登录已改变/)
  assert.equal(sends, 0)
  assert.equal(manager.list().length, 0)
})

test('cancelling while media preparation is pending prevents its send and releases the native URI', async () => {
  let finishCreate
  let sends = 0
  const manager = batchExports.createAttachmentBatchManager({
    getEpoch: () => 1,
    createMedia: media => new Promise(resolve => { finishCreate = () => resolve({ clientMsgID: media.uri }) }),
    createText: async text => ({ clientMsgID: 'caption', text }),
    send: async () => { sends++ },
  })
  const batch = manager.create('chat', [{ uri: 'native-file://retained-until-discard' }], 'caption')
  const running = manager.run(batch.id)
  await new Promise(resolve => setImmediate(resolve))
  manager.cancel(batch.id)
  finishCreate()
  await assert.rejects(running, /已取消/)
  const result = manager.get(batch.id)
  assert.equal(sends, 0)
  assert.equal(result.items[0].media, undefined)
  assert.equal(result.items[0].prepared, undefined)
  assert.equal(result.items[1].text, undefined)
})

test('a batch retry recognizes an attachment already delivered by the failed-message retry control', async () => {
  const h = setup()
  h.client.createMedia = async () => ({ clientMsgID: 'stable-batch-message', contentType: 102, status: 0 })
  let sends = 0
  h.client.send = async message => {
    sends++
    if (sends === 1)
      throw new Error('first attempt failed')
    return { ...message, status: 2 }
  }
  const batch = await h.createAttachmentBatch('chat', [{ type: 'file', uri: 'picked-file' }])
  await assert.rejects(h.runAttachmentBatch(batch.id), /first attempt failed/)
  const failed = h.runtime.state.messages.chat.find(item => item.clientMsgID === 'stable-batch-message')
  assert.equal(failed.status, 3)
  await h.retryMessage('chat', failed)
  await h.runAttachmentBatch(batch.id)
  assert.equal(sends, 2)
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'stable-batch-message').status, 2)
})


test('voice creation failure retains the recording for retry without duplicating delivery', async () => {
  const h = setup()
  const voice = { type: 'audio', uri: 'file://voice-take.m4a', duration: 3 }
  let creates = 0
  let sends = 0
  h.client.createMedia = async media => {
    assert.equal(media.uri, voice.uri)
    if (++creates === 1) throw new Error('voice creation failed')
    return { clientMsgID: 'voice', contentType: 103 }
  }
  h.client.send = async message => { sends++; return { ...message, status: 2 } }
  await assert.rejects(h.sendMedia('chat', voice), /voice creation failed/)
  const [batch] = h.listAttachmentBatches()
  assert.ok(batch)
  assert.equal(batch.items[0].media.uri, voice.uri)
  await h.runAttachmentBatch(batch.id)
  await h.runAttachmentBatch(batch.id)
  assert.equal(sends, 1)
})

for (const stale of [false, true])
  test(`focus history/read failures are ${stale ? 'ignored after account change' : 'reported for current account'}`, async () => {
    const h = setup()
    const failures = []
    const reported = []
    h.runtime.reportError = error => reported.push(error.message)
    h.client.history = () => new Promise((_resolve, reject) => failures.push(reject))
    h.client.read = () => new Promise((_resolve, reject) => failures.push(reject))
    h.focusConversation('chat')
    if (stale) h.runtime.generation++
    failures.forEach(reject => reject(new Error('old operation failed')))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(reported.length, stale ? 0 : 2)
  })

const eventsExports = {}
runInNewContext(ts.transpileModule(readFileSync(new URL('../application/events.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: eventsExports, setTimeout, clearTimeout, require: withI18n(path => path.includes('in-app-notice') ? { announceMessages: () => {} } : path.includes('encryption-sync') ? encryptionSync : path.includes('connect-catch-up') ? { createConnectCatchUp: () => ({ connected () {}, cancel () {} }), createSyncRetry: () => ({ failed () {}, finished () {}, cancel () {} }) } : path.includes('unavailable-retry') ? unavailableRetry : ({ mergeMessages: (_old, incoming) => incoming })) })
for (const stale of [false, true])
  test(`incoming message read failure is ${stale ? 'ignored after account change' : 'reported for current account'}`, async () => {
    const h = setup()
    const handlers = new Map()
    const reported = []
    let failRead
    h.client.on = (event, handler) => { handlers.set(event, handler); return () => {} }
    h.client.read = () => new Promise((_resolve, reject) => { failRead = reject })
    h.runtime.activeID = 'chat'
    h.runtime.drainMessages = () => {}
    // A background failure: said on the chat list (syncError), not inside the chat.
    h.runtime.reportSyncError = error => reported.push(error.message)
    const unsubscribe = eventsExports.subscribeEvents(h.client, h.runtime, { refresh: async () => {} }, { logout: async () => {}, epoch: h.runtime.generation })
    handlers.get('onRecvNewMessage')(h.original)
    if (stale) h.runtime.generation++
    failRead(new Error('read failed'))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(reported.length, stale ? 0 : 1)
    unsubscribe()
  })

test('location and contact card sends use native SDK types and carry rich quote metadata', async () => {
  const h = setup()
  h.original.sendTime = 1
  h.client.createLocation = async location => ({ clientMsgID: 'location', contentType: 109, locationElem: location })
  h.client.createCard = async card => ({ clientMsgID: 'card', contentType: 108, cardElem: card })
  await h.sendLocation('chat', { latitude: 31, longitude: 121, description: '上海' }, 'one')
  await h.sendCard('chat', { userID: 'alice', nickname: 'Alice', faceURL: '', ex: '' }, 'one')
  const location = h.runtime.state.messages.chat.find(item => item.clientMsgID === 'location')
  const card = h.runtime.state.messages.chat.find(item => item.clientMsgID === 'card')
  assert.equal(location.contentType, 109)
  assert.equal(location.locationElem.latitude, 31)
  assert.equal(card.contentType, 108)
  assert.equal(card.cardElem.userID, 'alice')
  assert.equal(composerExports.readReply(card).clientMsgID, 'one')
  await assert.rejects(h.sendLocation('chat', { latitude: 999, longitude: 0, description: 'invalid' }))
})
test('replying with attachments and caption preserves the original source for both', async () => {
  const h = setup()
  h.original.sendTime = 1
  await h.sendAttachmentBatchChecked('chat', [{ type: 'image', uri: 'file://test' }], 'caption', 'one')
  const media = h.runtime.state.messages.chat.find(item => item.clientMsgID === 'media')
  assert.equal(media.contentType, 102)
  assert.equal(composerExports.readReply(media).clientMsgID, 'one')
  assert.equal(h.calls.find(call => call[0] === 'quote')[2].clientMsgID, 'one')
})

test('history loading follows the shared request and clears after failure', async () => {
  const h = setup()
  let reject
  h.client.history = () => new Promise((_resolve, fail) => { reject = fail })
  const first = h.loadHistory('chat', true)
  const second = h.loadHistory('chat', true)
  const settled = Promise.allSettled([first, second])
  assert.equal(h.runtime.state.historyLoading?.chat, true)
  reject(new Error('offline'))
  await settled
  assert.equal(h.runtime.state.historyLoading.chat, false)
  assert.equal(h.runtime.state.historyPaging.chat, false)
  assert.equal(h.runtime.state.messages.chat.length, 1)
})

test('stale history completion does not clear a new sessions loading state', async () => {
  const h = setup()
  let resolve
  h.client.history = () => new Promise(done => { resolve = done })
  const pending = h.loadHistory('chat', true)
  assert.equal(h.runtime.state.historyLoading?.chat, true)
  h.runtime.generation++
  h.runtime.state.historyLoading = { chat: true }
  h.runtime.state.historyPaging = { chat: true }
  resolve({ messageList: [], isEnd: true })
  await pending
  assert.equal(h.runtime.state.historyLoading.chat, true)
  assert.equal(h.runtime.state.historyPaging.chat, true)
})

test('conversation refresh stays silent while earlier history reports paging', async () => {
  const h = setup()
  let finish
  h.client.history = () => new Promise(resolve => { finish = resolve })
  const refresh = h.loadHistory('chat')
  assert.equal(h.runtime.state.historyLoading.chat, true)
  assert.equal(h.runtime.state.historyPaging?.chat, false)
  finish({ messageList: [], isEnd: false })
  await refresh
  const page = h.loadHistory('chat', true)
  assert.equal(h.runtime.state.historyPaging.chat, true)
  finish({ messageList: [], isEnd: true })
  await page
  assert.equal(h.runtime.state.historyPaging.chat, false)
})

function heldSetup () {
  const h = setup()
  timers.clear()
  const saved = new Map()
  const outbox = {
    load: async () => [...saved.values()],
    save: async (_scope, held) => { saved.set(held.message.clientMsgID, held) },
    remove: async (_scope, id) => { saved.delete(id) },
  }
  const sends = []
  h.client.send = async message => { sends.push(message.clientMsgID); return { ...message, status: 2 } }
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, undefined, undefined, undefined, outbox)
  const shown = id => h.runtime.state.messages.chat.find(item => item.clientMsgID === id)?.status
  const tick = () => new Promise(resolve => setImmediate(resolve))
  return { ...h, messaging, saved, sends, shown, tick }
}

test('a message sent offline waits for the connection, then is kept failed on the device and not given to the SDK', async () => {
  const h = heldSetup()
  h.runtime.update({ status: 'offline' })
  let shownCalled = false
  const sent = h.messaging.sendTextChecked('chat', 'hello', () => { shownCalled = true })
  await h.tick()
  assert.equal(h.shown('caption'), 1)
  assert.equal(shownCalled, true)
  assert.equal([...timers][0].ms, 10000)
  ;[...timers][0].action()
  await assert.rejects(sent, error => error.key === 'status.offline')
  assert.equal(h.shown('caption'), 3)
  assert.deepEqual(h.sends, [])
  assert.equal(h.saved.get('caption').conversationID, 'chat')
  assert.equal(h.runtime.state.heldMessages.chat.clientMsgID, 'caption')
  // The connection coming back does not send it: only the user's retry does.
  h.runtime.update({ status: 'connected' })
  await h.tick()
  assert.deepEqual(h.sends, [])
  await h.messaging.retryMessage('chat', h.runtime.state.messages.chat.find(item => item.clientMsgID === 'caption'))
  assert.deepEqual(h.sends, ['caption'])
  assert.equal(h.shown('caption'), 2)
  assert.equal(h.saved.size, 0)
  assert.equal(h.runtime.state.heldMessages.chat, undefined)
})

test('a message held offline that cannot be saved on the device says so', async () => {
  const h = heldSetup()
  h.runtime.update({ status: 'offline' })
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, undefined, undefined, undefined, {
    load: async () => [],
    save: async () => { throw new Error('disk full') },
    remove: async () => {},
  })
  const sent = messaging.sendTextChecked('chat', 'hello', () => {})
  await h.tick()
  ;[...timers][0].action()
  await assert.rejects(sent, error => error.key === 'send.notKept')
  assert.equal(h.shown('caption'), 3)
})

test('a message sent offline goes to the SDK when the connection comes back within the wait', async () => {
  const h = heldSetup()
  h.runtime.update({ status: 'offline' })
  const sent = h.messaging.sendTextChecked('chat', 'hello', () => {})
  await h.tick()
  h.runtime.update({ status: 'connected' })
  await sent
  assert.deepEqual(h.sends, ['caption'])
  assert.equal(h.shown('caption'), 2)
  assert.equal(timers.size, 0)
  assert.equal(h.saved.size, 0)
})

test('retrying offline keeps the message failed without giving it to the SDK', async () => {
  const h = heldSetup()
  h.runtime.update({ status: 'offline' })
  const failed = { clientMsgID: 'failed', status: 3, sendID: 'me', contentType: 101, sendTime: 5 }
  h.runtime.addMessages('chat', [failed])
  const retry = h.messaging.retryMessage('chat', failed)
  await h.tick()
  assert.equal(h.shown('failed'), 1)
  ;[...timers][0].action()
  await retry
  assert.equal(h.shown('failed'), 3)
  assert.deepEqual(h.sends, [])
})

test('held messages come back after a restart, and go once the SDK history has them', async () => {
  const h = heldSetup()
  const kept = { clientMsgID: 'kept', status: 3, sendID: 'me', contentType: 101, sendTime: 9 }
  h.saved.set('kept', { conversationID: 'chat', message: kept })
  await h.messaging.restoreHeldMessages()
  assert.equal(h.shown('kept'), 3)
  assert.equal(h.runtime.state.heldMessages.chat.clientMsgID, 'kept')
  h.client.history = async () => ({ messageList: [h.original, { ...kept, status: 2 }], isEnd: true })
  await h.messaging.loadHistory('chat')
  assert.equal(h.shown('kept'), 2)
  assert.equal(h.saved.size, 0)
  assert.equal(h.runtime.state.heldMessages.chat, undefined)
})

test('an attachment batch keeps its own message offline: nothing is held for it', async () => {
  const h = heldSetup()
  h.runtime.update({ status: 'offline' })
  const sent = h.messaging.sendAttachmentBatchChecked('chat', [{ uri: 'file:///photo.jpg', type: 'image' }])
  for (let step = 0; step < 5 && !timers.size; step++)
    await h.tick()
  ;[...timers][0].action()
  await assert.rejects(sent)
  assert.equal(h.shown('media'), 3)
  assert.equal(h.saved.size, 0)
  assert.deepEqual(h.sends, [])
})
test('a history read the SDK never answers stops loading without saying anything', async () => {
  const h = setup()
  const reported = []
  h.runtime.reportError = error => reported.push(error)
  h.client.history = () => new Promise(() => {})
  h.client.read = async () => {}
  h.focusConversation('chat')
  assert.equal(h.runtime.state.historyLoading.chat, true)
  const timer = [...timers].find(item => item.ms === exports.HISTORY_TIMEOUT)
  assert.ok(timer, 'the read is timed')
  timers.delete(timer)
  timer.action()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.runtime.state.historyLoading.chat, false)
  assert.deepEqual(reported, [])
})

test('history the SDK reads after the wait is given up is still shown', async () => {
  const h = setup()
  let answer
  h.client.history = () => new Promise(resolve => { answer = resolve })
  h.client.read = async () => {}
  h.focusConversation('chat')
  const timer = [...timers].find(item => item.ms === exports.HISTORY_TIMEOUT)
  timers.delete(timer)
  timer.action()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.runtime.state.historyLoading.chat, false)
  answer({ messageList: [{ clientMsgID: 'late', status: 2, sendID: 'bob', contentType: 101, sendTime: 5 }], isEnd: true })
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(h.runtime.state.messages.chat.some(item => item.clientMsgID === 'late'))
})

test('earlier history the user asked for is said when it fails, offline as the want of the server', () => {
  const h = setup()
  const reported = []
  h.runtime.reportError = error => reported.push(error)
  h.runtime.state.status = 'connected'
  h.reportEarlierHistoryError(exports.historyTimedOut)
  assert.equal(reported[0].key, 'error.network')
  h.runtime.state.status = 'offline'
  h.reportEarlierHistoryError(exports.historyTimedOut)
  assert.equal(reported[1], exports.historyTimedOut)
})

test('history failing offline is not said: the header already says 未连接', () => {
  const h = setup()
  const reported = []
  h.runtime.reportError = error => reported.push(error)
  h.runtime.state.status = 'offline'
  h.reportHistoryError(new Error('network'))
  h.runtime.state.status = 'connecting'
  h.reportHistoryError(new Error('network'))
  assert.deepEqual(reported, [])
  h.runtime.state.status = 'connected'
  h.reportHistoryError(new Error('broken'))
  assert.equal(reported.length, 1)
})

test('protected attachments and their captions use protected message creation', async () => {
  const h = setup()
  h.client.protectsLocalOutbox = () => true
  h.client.createMedia = async () => assert.fail('ordinary media creation')
  h.client.createText = async () => assert.fail('ordinary text creation')
  h.client.createProtectedText = async text => { h.calls.push(['protected-text', text]); return { clientMsgID: 'caption', contentType: 101 } }
  h.client.createProtectedMedia = async media => { h.calls.push(['protected-media', media.type]); return { clientMsgID: 'media', contentType: 105 } }
  const messaging = exports.createMessaging(h.runtime, h.client)
  await messaging.sendAttachmentBatchChecked('chat', [{ type: 'image', uri: 'file:///fixture.jpg' }], 'fixture caption')
  assert.deepEqual(h.calls, [['protected-media', 'image'], ['protected-text', 'fixture caption']])
})

test('encrypted text can only be forwarded through the protected destination path', async () => {
  const h = setup()
  h.original.encryptedText = true
  h.original.textElem = { content: 'fixture body' }
  let protectedDestination = false
  h.client.protectsLocalOutbox = () => protectedDestination
  h.client.createForward = async () => assert.fail('ordinary forward creation')
  h.client.createProtectedText = async (text, quote, forward) => {
    h.calls.push([text, quote, forward])
    return { clientMsgID: 'encrypted-forward', contentType: 101 }
  }
  await assert.rejects(h.forwardMessage('chat', h.original, 'chat'), { key: 'e2ee.messageUnsupported' })
  protectedDestination = true
  await h.forwardMessage('chat', h.original, 'chat')
  assert.deepEqual(h.calls, [['fixture body', undefined, true]])
})

test('an encrypted reply is forwarded as its own words, without the quote', async () => {
  const h = setup()
  h.client.protectsLocalOutbox = () => true
  h.client.createForward = async () => assert.fail('ordinary forward creation')
  h.client.createProtectedText = async (text, quote, forward) => {
    h.calls.push([text, quote, forward])
    return { clientMsgID: 'encrypted-forward', contentType: 101 }
  }
  Object.assign(h.original, { encryptedText: true, contentType: 114, textElem: undefined, quoteElem: { text: 'my answer', quoteMessage: { clientMsgID: 'q', contentType: 101, textElem: { content: 'question' } } } })
  await h.forwardMessage('chat', h.original, 'chat')
  assert.deepEqual(h.calls, [['my answer', undefined, true]])
})

test('encrypted structured messages can be sent and forwarded without the ordinary forward API', async () => {
  const h = setup()
  h.client.protectsLocalOutbox = () => true
  h.client.createCard = async card => ({ clientMsgID: 'encrypted-card', contentType: 108, cardElem: card, encryptedText: true })
  h.client.createLocation = async location => ({ clientMsgID: 'encrypted-location', contentType: 109, locationElem: location, encryptedText: true })
  h.client.createForward = async () => assert.fail('ordinary forwarding exposed structured plaintext')
  h.client.createProtectedStructuredForward = async source => ({ ...source, clientMsgID: 'structured-forward', encryptedForward: true })
  await h.sendCard('chat', { userID: 'a', nickname: 'Alice', faceURL: '', ex: '' })
  await h.sendLocation('chat', { latitude: 1, longitude: 2, description: 'Meeting' })
  const card = h.runtime.state.messages.chat.find(message => message.clientMsgID === 'encrypted-card')
  await h.forwardMessage('chat', card, 'chat')
  assert.equal(h.runtime.state.messages.chat.find(message => message.clientMsgID === 'structured-forward').cardElem.userID, 'a')
})

test('protected edits are sealed for the extras record and revocations use the native revoke', async () => {
  const h = setup()
  h.original.encryptedText = true
  h.client.protectsLocalOutbox = () => true
  h.client.send = async () => assert.fail('an edit or revocation was sent as a message')
  h.client.sealProtectedEdit = async (conversation, target, text) => { h.calls.push(['seal', conversation.conversationID, target, text]); return 'sealed' }
  h.client.openProtectedEdit = async (id, source, sealed, at) => { h.calls.push(['open', id, source.clientMsgID, sealed, at]); return 'new' }
  assert.equal(await h.sealEncryptedEdit('chat', 'one', 'new'), 'sealed')
  assert.equal(await h.openEncryptedEdit('chat', h.original, 'sealed', 5), 'new')
  h.applyEncryptedEdit('chat', h.original, 'new', 5)
  const edited = h.runtime.state.messages.chat.find(message => message.clientMsgID === 'edit/one/5')
  assert.deepEqual(edited.encryptedControl, { target: 'one', type: 'edit', text: 'new', at: 5 })
  await h.revokeMessage('chat', 'one')
  assert.deepEqual(h.calls, [['seal', 'chat', 'one', 'new'], ['open', 'chat', 'one', 'sealed', 5], ['chat', 'one']])
  const revoked = h.runtime.state.messages.chat.find(message => message.clientMsgID === 'one')
  assert.equal(revoked.contentType, 2101)
  assert.equal(revoked.textElem, undefined)
})

test('a sealed edit that does not verify leaves the message as it was', async () => {
  const h = setup()
  h.client.openProtectedEdit = async () => { throw new Error('wrong author') }
  assert.equal(await h.openEncryptedEdit('chat', h.original, 'sealed', 5), undefined)
})

test('only the author can seal an edit of a readable encrypted message', async () => {
  const h = setup()
  h.client.sealProtectedEdit = async () => 'sealed'
  await assert.rejects(h.sealEncryptedEdit('chat', 'one', 'new'), error => error.key === 'extras.cantEdit')
  h.original.encryptedText = true
  h.original.sendID = 'other'
  await assert.rejects(h.sealEncryptedEdit('chat', 'one', 'new'), error => error.key === 'extras.cantEdit')
})

test('an encrypted latest message previews its sealed edit', async () => {
  const h = setup()
  const latest = { ...h.original, encryptedText: true, textElem: { content: 'old' } }
  h.client.conversations = async offset => offset ? [] : [{ conversationID: 'chat', latestMsg: JSON.stringify(latest) }]
  h.client.openProtectedEdit = async () => 'new'
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, { load: async () => ({ one: { cipher: 'sealed', editedAt: 5, revision: 1 } }) })
  await messaging.refresh()
  assert.equal(JSON.parse(h.runtime.state.conversations[0].latestMsg).textElem.content, 'new')
})

test('opaque history cursors advance even when a page contains only hidden control messages', async () => {
  const h = setup()
  h.runtime.state.messages.chat = []
  h.runtime.addMessages = (_id, incoming) => { h.runtime.state.messages.chat.push(...incoming.filter(message => !message.encryptedControl)) }
  h.client.history = async (_id, cursor) => {
    h.calls.push(['history', cursor])
    return cursor === ''
      ? { messageList: [{ clientMsgID: 'hidden', encryptedControl: { target: 'old', type: 'revoke', at: 2 }, contentType: 110, sendTime: 2 }], cursor: 'next-page', isEnd: false }
      : { messageList: [{ ...h.original, clientMsgID: 'old', sendTime: 1 }], cursor: 'local-end', isEnd: true }
  }
  await h.ensureMessageLoaded('chat', 'old')
  assert.deepEqual(h.calls, [['history', ''], ['history', 'next-page']])
})


test('encrypted search uses the native index without loading SDK history or server projections', async () => {
  const h = setup()
  h.client.protectsLocalOutbox = () => true
  h.client.search = async (id, keyword, page) => {
    h.calls.push(['native-search', id, keyword, page])
    return { messages: [{ ...h.original, encryptedText: true }], total: 1 }
  }
  const result = await h.searchMessages('chat', 'private', 2)
  assert.equal(result.total, 1)
  assert.deepEqual(h.calls, [['native-search', 'chat', 'private', 2]])
})

test('forwarding resolves same-ID messages and their edit records within the selected source chat', async () => {
  const h = setup()
  h.original.textElem = { content: 'selected source' }
  h.runtime.state.messages = { foreign: [{ ...h.original, encryptedText: true, textElem: { content: 'foreign private body' } }], chat: [h.original] }
  let forwarded
  const scopes = []
  h.client.createForward = async source => {
    forwarded = source
    return { ...source, clientMsgID: 'scoped-forward' }
  }
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, { load: async (id, ids) => {
    scopes.push([id, [...ids]])
    return { one: { text: 'selected edit', revision: 1 } }
  } })
  await messaging.forwardMessage('chat', h.original, 'chat')
  assert.equal(forwarded.textElem.content, 'selected edit')
  assert.equal(forwarded.encryptedText, undefined)
  assert.deepEqual(scopes, [['chat', ['one']]])
})

test('an evicted source uses its captured message rather than a same-ID message in another chat', async () => {
  const h = setup()
  h.original.textElem = { content: 'captured source' }
  h.runtime.state.messages = { foreign: [{ ...h.original, textElem: { content: 'unrelated body' } }], chat: [] }
  let forwarded
  h.client.createForward = async source => {
    forwarded = source
    return { ...source, clientMsgID: 'captured-forward' }
  }
  await h.forwardMessage('chat', h.original, 'chat')
  assert.equal(forwarded.textElem.content, 'captured source')
})

test('encrypted forwarding selects plaintext only from the specified decrypted source', async () => {
  const h = setup()
  h.original.encryptedText = true
  h.original.textElem = { content: 'selected encrypted body' }
  h.runtime.state.messages = { foreign: [{ ...h.original, textElem: { content: 'foreign encrypted body' } }], chat: [h.original] }
  h.client.protectsLocalOutbox = () => true
  h.client.createForward = async () => assert.fail('ordinary forward used')
  let forwarded
  h.client.createProtectedText = async text => {
    forwarded = text
    return { clientMsgID: 'protected-scoped-forward', contentType: 101 }
  }
  await h.forwardMessage('chat', h.original, 'chat')
  assert.equal(forwarded, 'selected encrypted body')
})

test('a revoked source is rejected after the asynchronous edit lookup', async () => {
  const h = setup()
  let entered
  let release
  const active = new Promise(resolve => { entered = resolve })
  const held = new Promise(resolve => { release = resolve })
  h.client.createForward = async () => assert.fail('revoked source was forwarded')
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, { load: async () => {
    entered()
    await held
    return {}
  } })
  const forwarding = messaging.forwardMessage('chat', h.original, 'chat')
  await active
  h.runtime.state.messages.chat = [{ ...h.original, contentType: 2101 }]
  release()
  await assert.rejects(forwarding, { key: 'forward.notAllowed' })
})

test('a source revealed as encrypted during lookup cannot be forwarded to a plaintext destination', async () => {
  const h = setup()
  h.client.createForward = async () => assert.fail('decrypted source escaped via plaintext forwarding')
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, { load: async () => {
    h.runtime.state.messages.chat = [{ ...h.original, encryptedText: true, textElem: { content: 'decrypted' } }]
    return {}
  } })
  await assert.rejects(messaging.forwardMessage('chat', h.original, 'chat'), { key: 'e2ee.messageUnsupported' })
})

test('forwarding retains a newer in-memory edit than the delayed projection response', async () => {
  const h = setup()
  h.original.textElem = { content: 'initial body' }
  h.original.projection = { text: 'newer edit', revision: 2 }
  let forwarded
  h.client.createForward = async source => {
    forwarded = source
    return { ...source, clientMsgID: 'newer-forward' }
  }
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, { load: async () => ({ one: { text: 'stale edit', revision: 1 } }) })
  await messaging.forwardMessage('chat', h.original, 'chat')
  assert.equal(forwarded.textElem.content, 'newer edit')
})

test('a source revoked while the SDK creates a forward is not sent', async () => {
  const h = setup()
  h.client.createForward = async source => {
    h.runtime.state.messages.chat = [{ ...h.original, contentType: 2101 }]
    return { ...source, clientMsgID: 'never-sent' }
  }
  h.client.send = async () => assert.fail('revoked forward was sent')
  await assert.rejects(h.forwardMessage('chat', h.original, 'chat'), { key: 'forward.notAllowed' })
})

test('forwarding without an explicit source conversation fails before any SDK creation', async () => {
  const h = setup()
  h.client.createForward = async () => assert.fail('source context was inferred')
  await assert.rejects(h.forwardMessage('chat', h.original), { key: 'forward.notAllowed' })
})

test('text replies recheck a revoked source after loading edits without clearing the composer', async () => {
  const h = setup()
  let shown = false
  h.client.createQuote = async () => assert.fail('revoked quote was created')
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, { load: async () => {
    h.runtime.state.messages.chat = [{ ...h.original, contentType: 2101 }]
    return {}
  } })
  await assert.rejects(messaging.sendQuote('chat', 'retained draft', 'one', () => { shown = true }), { key: 'send.quoteGone' })
  assert.equal(shown, false)
})

test('text replies recheck the source after asynchronous SDK creation', async () => {
  const h = setup()
  h.client.createQuote = async () => {
    h.runtime.state.messages.chat = [{ ...h.original, contentType: 2101 }]
    return { clientMsgID: 'unsent-quote', contentType: 114 }
  }
  h.client.send = async () => assert.fail('revoked quote was sent')
  await assert.rejects(h.sendQuote('chat', 'retained', 'one'), { key: 'send.quoteGone' })
})

test('all non-text reply paths reject decrypted source content when encryption is unavailable', async () => {
  const h = setup()
  h.original.encryptedText = true
  h.original.textElem = { content: 'verified private quote' }
  h.client.createMedia = async () => assert.fail('plaintext media quote was created')
  h.client.createCard = async () => assert.fail('plaintext card quote was created')
  h.client.createLocation = async () => assert.fail('plaintext location quote was created')
  const operations = [
    () => h.sendCard('chat', { userID: 'alice', nickname: 'Alice' }, 'one'),
    () => h.sendLocation('chat', { latitude: 1, longitude: 2, description: 'fixture' }, 'one'),
    () => h.sendMedia('chat', { type: 'image', uri: 'fixture-image' }, 'one'),
    () => h.sendMedia('chat', { type: 'audio', uri: 'fixture-audio', duration: 1 }, 'one'),
    () => h.createAttachmentBatch('chat', [{ type: 'file', uri: 'fixture-file' }], '', 'one'),
  ]
  for (const operation of operations)
    await assert.rejects(operation(), { key: 'e2ee.messageUnsupported' })
  assert.equal(h.listAttachmentBatches().length, 0)
})

test('non-text replies stop before SDK creation if the account changes during edit lookup', async () => {
  const h = setup()
  h.client.createCard = async () => assert.fail('old account quote reached the SDK')
  const messaging = exports.createMessaging(h.runtime, h.client, undefined, { load: async () => {
    h.runtime.generation++
    return {}
  } })
  await assert.rejects(messaging.sendCard('chat', { userID: 'alice', nickname: 'Alice' }, 'one'), { key: 'session.changedResend' })
})

test('media, cards and locations recheck revocation before sending their created messages', async () => {
  for (const kind of ['media', 'card', 'location']) {
    const h = setup()
    const create = async () => {
      h.runtime.state.messages.chat = [{ ...h.original, contentType: 2101 }]
      return { clientMsgID: 'unsent-' + kind, contentType: 102 }
    }
    h.client.createMedia = create
    h.client.createCard = create
    h.client.createLocation = create
    h.client.send = async () => assert.fail('revoked non-text quote was sent')
    const sending = kind === 'media' ? h.sendMedia('chat', { type: 'image', uri: 'fixture-image' }, 'one')
      : kind === 'card' ? h.sendCard('chat', { userID: 'alice', nickname: 'Alice' }, 'one')
        : h.sendLocation('chat', { latitude: 1, longitude: 2, description: 'fixture' }, 'one')
    await assert.rejects(sending, { key: 'send.quoteGone' })
  }
})


test('protected drafts cannot be sent or retried through an ordinary conversation', async () => {
  const h = heldSetup()
  const errors = []
  h.runtime.reportSendError = error => errors.push(error.key)
  const message = { clientMsgID: 'protected-draft', contentType: 101, encryptedText: true, textElem: { content: 'private' } }
  await assert.rejects(h.messaging.sendPreparedChecked('chat', message), error => error.key === 'e2ee.messageUnsupported')
  await h.messaging.retryMessage('chat', message)
  assert.deepEqual(h.sends, [])
  assert.equal(h.saved.size, 0)
  assert.deepEqual(errors, ['e2ee.messageUnsupported'])
})

test('a pre-send callback cannot downgrade a protected draft', async () => {
  for (const method of ['sendPreparedChecked', 'retryMessage']) {
    const h = setup()
    let protectedMode = true
    const errors = []
    h.client.protectsLocalOutbox = () => protectedMode
    h.client.send = async () => assert.fail('must not hand protected draft to ordinary SDK')
    h.runtime.reportSendError = error => errors.push(error.key)
    const messaging = exports.createMessaging(h.runtime, h.client, async () => { protectedMode = false })
    const result = messaging[method]('chat', { clientMsgID: 'protected-draft', contentType: 101, encryptedText: true })
    if (method === 'sendPreparedChecked')
      await assert.rejects(result, error => error.key === 'e2ee.messageUnsupported')
    else {
      await result
      assert.deepEqual(errors, ['e2ee.messageUnsupported'])
    }
  }
})

test('a protected offline draft never enters the ordinary outbox after protection disappears', async () => {
  const h = heldSetup()
  let protectedMode = true
  let staged = 0
  h.client.protectsLocalOutbox = () => protectedMode
  h.client.stageProtectedMessage = async () => { staged++ }
  h.runtime.update({ status: 'offline' })
  const sent = h.messaging.sendPreparedChecked('chat', { clientMsgID: 'protected-offline', contentType: 101, encryptedText: true })
  const rejected = assert.rejects(sent, error => error.key === 'e2ee.messageUnsupported')
  await h.tick()
  assert.equal(staged, 1)
  protectedMode = false
  for (const timer of [...timers]) timer.action()
  await rejected
  assert.equal(h.saved.size, 0)
  assert.deepEqual(h.sends, [])
})

test('account replacement keeps its session error ahead of a protection-state change', async () => {
  const h = setup()
  let protectedMode = true
  h.client.protectsLocalOutbox = () => protectedMode
  h.client.send = async () => assert.fail('replacement account must not send old draft')
  const messaging = exports.createMessaging(h.runtime, h.client, async () => {
    h.runtime.generation++
    protectedMode = false
  })
  await assert.rejects(messaging.sendPreparedChecked('chat', { clientMsgID: 'old-draft', contentType: 101, encryptedText: true }), error => error.key === 'session.changedResend')
  assert.equal(h.runtime.state.messages.chat.some(message => message.clientMsgID === 'old-draft'), false)
})


test('protected online drafts wait for durable staging before being shown', async () => {
  const h = setup()
  let release
  const committed = new Promise(resolve => { release = resolve })
  let staged = 0
  let shown = 0
  let sent = 0
  h.client.protectsLocalOutbox = () => true
  h.client.stageProtectedMessage = async () => { staged++; await committed }
  h.client.send = async message => { sent++; return { ...message, status: 2 } }
  const message = { clientMsgID: 'durable-online', contentType: 101, encryptedText: true, textElem: { content: 'keep this draft' } }
  const operation = h.sendPreparedChecked('chat', message, () => { shown++ })
  try {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(staged, 1)
    assert.equal(shown, 0, 'the draft cannot be cleared before the encrypted commit')
    assert.equal(sent, 0)
    assert.equal(h.runtime.state.messages.chat.some(item => item.clientMsgID === message.clientMsgID), false)
  } finally {
    release()
    await operation
  }
  assert.equal(shown, 1)
  assert.equal(sent, 1)
  assert.equal(staged, 1)
})

test('a protected staging failure retains the composer draft and never sends', async () => {
  const h = setup()
  let shown = 0
  let sent = 0
  h.client.protectsLocalOutbox = () => true
  h.client.stageProtectedMessage = async () => { throw new Error('encrypted storage unavailable') }
  h.client.send = async message => { sent++; return { ...message, status: 2 } }
  await assert.rejects(h.sendPreparedChecked('chat', { clientMsgID: 'unstaged', contentType: 101, encryptedText: true }, () => { shown++ }), /encrypted storage unavailable/)
  assert.equal(shown, 0)
  assert.equal(sent, 0)
})

test('account replacement during protected staging cannot clear the draft or send', async () => {
  const h = setup()
  let shown = 0
  let sent = 0
  h.client.protectsLocalOutbox = () => true
  h.client.stageProtectedMessage = async () => { h.runtime.generation++ }
  h.client.send = async message => { sent++; return { ...message, status: 2 } }
  await assert.rejects(h.sendPreparedChecked('chat', { clientMsgID: 'replaced-stage', contentType: 101, encryptedText: true }, () => { shown++ }), error => error.key === 'session.changedResend')
  assert.equal(shown, 0)
  assert.equal(sent, 0)
})


test('a protected sender without durable staging cannot clear its draft', async () => {
  const h = setup()
  let shown = 0
  let sent = 0
  h.client.protectsLocalOutbox = () => true
  delete h.client.stageProtectedMessage
  h.client.send = async message => { sent++; return { ...message, status: 2 } }
  await assert.rejects(h.sendPreparedChecked('chat', { clientMsgID: 'missing-stage', contentType: 101, encryptedText: true }, () => { shown++ }), error => error.key === 'e2ee.messageUnsupported')
  assert.equal(shown, 0)
  assert.equal(sent, 0)
})

function pendingHistorySetup () {
  const h = setup()
  h.runtime.state.messages.chat = []
  h.runtime.state.conversations = [{ conversationID: 'chat', conversationType: 1, userID: 'peer', encryptionEnabled: true }]
  h.client.protectsLocalOutbox = () => true
  const pending = { clientMsgID: 'retained-pending', sendID: 'me', recvID: 'peer', sendTime: 20, status: 3, contentType: 101, encryptedText: true, encryptedPending: true }
  const failed = { ...pending, sendTime: 10, contentType: 110, encryptedPending: undefined, encryptedUnavailable: true }
  h.client.protectedPendingMessages = async () => [pending]
  h.client.history = async () => ({ messageList: [failed], isEnd: true })
  h.client.send = async message => { h.calls.push(['retry-pending', message]); return { ...message, encryptedPending: undefined, status: 2, seq: 1 } }
  const messaging = exports.createMessaging(h.runtime, h.client)
  return { ...h, messaging, pending, failed }
}

test('durable pending survives a failed SDK history row and retries its original ID', async () => {
  const h = pendingHistorySetup()
  await h.messaging.loadHistory('chat')
  const row = h.runtime.state.messages.chat[0]
  assert.equal(row.encryptedPending, true)
  assert.equal(row.encryptedUnavailable, undefined)
  assert.equal(row.status, 3)
  await h.messaging.retryMessage('chat', row)
  const sent = h.calls.find(call => call[0] === 'retry-pending')[1]
  assert.equal(sent.clientMsgID, h.pending.clientMsgID)
  assert.equal(sent.encryptedPending, true)
})

test('durable pending repairs an already displayed failed SDK row', async () => {
  const h = pendingHistorySetup()
  h.runtime.state.messages.chat = [h.failed]
  await h.messaging.loadHistory('chat')
  assert.equal(h.runtime.state.messages.chat.length, 1)
  assert.equal(h.runtime.state.messages.chat[0].encryptedPending, true)
  assert.equal(h.runtime.state.messages.chat[0].encryptedUnavailable, undefined)
})

test('earlier SDK pages cannot replace an existing durable pending message', async () => {
  const h = pendingHistorySetup()
  h.runtime.state.messages.chat = [h.pending]
  await h.messaging.loadHistory('chat', true)
  assert.equal(h.runtime.state.messages.chat[0].encryptedPending, true)
  assert.equal(h.runtime.state.messages.chat[0].status, 3)
})

test('successful SDK history replaces a durable pending placeholder', async () => {
  const h = pendingHistorySetup()
  h.client.history = async () => ({ messageList: [{ ...h.pending, encryptedPending: undefined, status: 2, seq: 1, textElem: { content: 'accepted' } }], isEnd: true })
  await h.messaging.loadHistory('chat')
  const row = h.runtime.state.messages.chat[0]
  assert.equal(row.encryptedPending, undefined)
  assert.equal(row.status, 2)
  assert.equal(row.textElem.content, 'accepted')
})

test('a delayed failed history row cannot undo a completed durable retry', async () => {
  const h = pendingHistorySetup()
  // History already shown reaches the pending message's time, so it shows before the read ends.
  h.runtime.state.messages.chat = [{ clientMsgID: 'older', sendID: 'peer', recvID: 'me', sendTime: 5, seq: 1, status: 2, contentType: 101 }]
  let finish
  h.client.history = () => new Promise(resolve => { finish = resolve })
  const loading = h.messaging.loadHistory('chat')
  await new Promise(resolve => setImmediate(resolve))
  await h.messaging.retryMessage('chat', h.runtime.state.messages.chat[0])
  assert.equal(h.runtime.state.messages.chat[0].status, 2)
  finish({ messageList: [h.failed], isEnd: true })
  await loading
  assert.equal(h.runtime.state.messages.chat[0].status, 2)
  assert.equal(h.runtime.state.messages.chat[0].encryptedPending, undefined)
})

test('history refresh preserves a durable retry that is still sending', async () => {
  const h = pendingHistorySetup()
  h.runtime.state.messages.chat = [h.pending]
  let finish
  h.client.send = message => new Promise(resolve => { finish = () => resolve({ ...message, encryptedPending: undefined, status: 2, seq: 1 }) })
  const retry = h.messaging.retryMessage('chat', h.pending)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.runtime.state.messages.chat[0].status, 1)
  await h.messaging.loadHistory('chat')
  assert.equal(h.runtime.state.messages.chat[0].status, 1)
  assert.equal(h.runtime.state.messages.chat[0].encryptedPending, true)
  finish()
  await retry
  assert.equal(h.runtime.state.messages.chat[0].status, 2)
})
test('a burst of refreshes runs the one under way and one after it, not one each', async () => {
  const h = setup()
  let reads = 0
  let release
  h.client.conversations = async () => {
    reads++
    if (reads === 1)
      await new Promise(resolve => { release = resolve })
    return []
  }
  h.runtime.mergeConversations = () => {}
  const first = h.refresh()
  const burst = [h.refresh(), h.refresh(), h.refresh()]
  await Promise.resolve()
  assert.equal(reads, 1)
  release()
  await Promise.all([first, ...burst])
  assert.equal(reads, 2)
  // An earlier session's refresh, which may never finish, is not waited for.
  h.client.conversations = () => new Promise(() => {})
  void h.refresh()
  h.runtime.generation++
  h.client.conversations = async () => { reads++; return [] }
  await h.refresh()
  assert.equal(reads, 3)
})

test('an unsent message older than the history read so far waits until the history reaches it', async () => {
  const h = pendingHistorySetup()
  const old = { ...h.pending, clientMsgID: 'old-pending', sendTime: 15 }
  const recent = { ...h.pending, clientMsgID: 'recent-pending', sendTime: 60 }
  h.client.protectedPendingMessages = async () => [old, recent]
  const row = (id, sendTime, seq) => ({ clientMsgID: id, sendID: 'peer', recvID: 'me', sendTime, seq, status: 2, contentType: 101 })
  h.client.history = async () => ({ messageList: [row('b', 50, 2), row('c', 55, 3)], isEnd: false })
  await h.messaging.loadHistory('chat')
  assert.deepEqual(h.runtime.state.messages.chat.map(message => message.clientMsgID).sort(), ['b', 'c', 'recent-pending'])
  h.client.history = async () => ({ messageList: [row('a', 10, 1)], isEnd: false })
  await h.messaging.loadHistory('chat', true)
  assert.deepEqual(h.runtime.state.messages.chat.map(message => message.clientMsgID).sort(), ['a', 'b', 'c', 'old-pending', 'recent-pending'])
})

test('an unsent message older than all history shows once the history is read to its start', async () => {
  const h = pendingHistorySetup()
  const old = { ...h.pending, clientMsgID: 'old-pending', sendTime: 1 }
  h.client.protectedPendingMessages = async () => [old]
  const row = (id, sendTime, seq) => ({ clientMsgID: id, sendID: 'peer', recvID: 'me', sendTime, seq, status: 2, contentType: 101 })
  h.client.history = async () => ({ messageList: [row('b', 50, 2)], isEnd: false })
  await h.messaging.loadHistory('chat')
  assert.equal(h.runtime.state.messages.chat.some(message => message.clientMsgID === 'old-pending'), false)
  h.client.history = async () => ({ messageList: [row('a', 10, 1)], isEnd: true })
  await h.messaging.loadHistory('chat', true)
  assert.equal(h.runtime.state.messages.chat.some(message => message.clientMsgID === 'old-pending'), true)
})

test('unsent messages show when the history cannot be read and none is shown', async () => {
  const h = pendingHistorySetup()
  h.client.history = async () => { throw new Error('offline') }
  await assert.rejects(h.messaging.loadHistory('chat'))
  assert.deepEqual(h.runtime.state.messages.chat.map(message => message.clientMsgID), ['retained-pending'])
})

test('an earlier page the SDK reads after the wait is given up is not shown, and reading back goes on from where it was', async () => {
  const h = setup()
  h.runtime.state.messages.chat = [{ ...h.original, clientMsgID: 'shown', sendTime: 20 }]
  const reads = []
  let answer
  h.client.history = (_id, cursor) => { reads.push(cursor); return new Promise(resolve => { answer = resolve }) }
  const loading = h.loadHistory('chat', true)
  const timer = [...timers].find(item => item.ms === exports.HISTORY_TIMEOUT)
  timers.delete(timer)
  timer.action()
  await assert.rejects(loading, error => error === exports.historyTimedOut)
  answer({ messageList: [{ ...h.original, clientMsgID: 'late', sendTime: 5 }], isEnd: false, cursor: 'late' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.runtime.state.messages.chat.some(item => item.clientMsgID === 'late'), false)
  h.client.history = async (_id, cursor) => { reads.push(cursor); return { messageList: [], isEnd: true } }
  await h.loadHistory('chat', true)
  assert.deepEqual(reads, ['shown', 'shown'])
})

test('a jump whose reading back stops short reads once more from the newest page', async () => {
  const h = setup()
  h.runtime.state.messages.chat = [{ ...h.original, clientMsgID: 'a', sendTime: 30 }, { ...h.original, clientMsgID: 'b', sendTime: 20 }]
  h.runtime.update = patch => { h.runtime.state = { ...h.runtime.state, ...patch } }
  h.runtime.state.historyEnd = { chat: true }
  const reads = []
  const answers = { '': { messageList: [{ ...h.original, clientMsgID: 'a', sendTime: 30 }], isEnd: false, cursor: 'a' }, a: { messageList: [{ ...h.original, clientMsgID: 'b', sendTime: 20 }], isEnd: false, cursor: 'b' }, b: { messageList: [{ ...h.original, clientMsgID: 'target', sendTime: 10 }], isEnd: true, cursor: 'target' } }
  h.client.history = async (_id, cursor) => { reads.push(cursor); return answers[cursor] }
  await h.ensureMessageLoaded('chat', 'target')
  assert.deepEqual(reads, ['', 'a', 'b'])
  assert.ok(h.runtime.state.messages.chat.some(item => item.clientMsgID === 'target'))
})

test('a jump to a message not in the history still says so after reading once more', async () => {
  const h = setup()
  h.runtime.state.status = 'connected'
  h.runtime.state.messages.chat = [{ ...h.original, clientMsgID: 'a', sendTime: 30 }]
  h.runtime.update = patch => { h.runtime.state = { ...h.runtime.state, ...patch } }
  const reads = []
  h.client.history = async (_id, cursor) => { reads.push(cursor); return { messageList: cursor === '' ? [{ ...h.original, clientMsgID: 'a', sendTime: 30 }] : [], isEnd: cursor !== '', cursor: cursor === '' ? 'a' : undefined } }
  await assert.rejects(h.ensureMessageLoaded('chat', 'missing'), /未能在本机同步记录中找到该消息/)
  assert.deepEqual(reads, ['a', '', 'a'])
})

test('an earlier page with nothing in it is the start only when read while connected', async () => {
  const h = setup()
  h.runtime.state.messages.chat = [{ ...h.original, clientMsgID: 'shown', sendTime: 20 }]
  const reads = []
  h.client.history = async (_id, cursor) => { reads.push(cursor); return { messageList: [], isEnd: true } }
  for (const status of ['connecting', 'syncing', 'offline']) {
    h.runtime.state.status = status
    await h.loadHistory('chat', true)
    assert.equal(h.runtime.state.historyEnd.chat, false, status)
  }
  h.runtime.state.status = 'connected'
  await h.loadHistory('chat', true)
  assert.equal(h.runtime.state.historyEnd.chat, true)
  assert.deepEqual(reads, ['shown', 'shown', 'shown', 'shown'])
})

test('an earlier page given up on is not asked for again until the SDK has done with it', async () => {
  const h = setup()
  h.runtime.state.messages.chat = [{ ...h.original, clientMsgID: 'shown', sendTime: 20 }]
  const reads = []
  let answer
  h.client.history = (_id, cursor) => { reads.push(cursor); return new Promise(resolve => { answer = resolve }) }
  const giveUp = () => {
    const timer = [...timers].find(item => item.ms === exports.HISTORY_TIMEOUT)
    timers.delete(timer)
    timer.action()
  }
  const first = h.loadHistory('chat', true)
  giveUp()
  await assert.rejects(first, error => error === exports.historyTimedOut)
  const second = h.loadHistory('chat', true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(reads, ['shown'])
  giveUp()
  await assert.rejects(second, error => error === exports.historyTimedOut)
  answer({ messageList: [], isEnd: false })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(reads, ['shown'])
  h.client.history = async (_id, cursor) => { reads.push(cursor); return { messageList: [{ ...h.original, clientMsgID: 'older', sendTime: 10 }], isEnd: true } }
  await h.loadHistory('chat', true)
  assert.deepEqual(reads, ['shown', 'shown'])
  assert.ok(h.runtime.state.messages.chat.some(item => item.clientMsgID === 'older'))
})

test('a jump tapped while the connection comes up reads once it is up', async () => {
  const h = setup()
  h.runtime.state.messages.chat = [{ ...h.original, clientMsgID: 'a', sendTime: 30 }]
  h.runtime.state.status = 'connecting'
  const reads = []
  h.client.history = async (_id, cursor) => { reads.push(cursor); return { messageList: [{ ...h.original, clientMsgID: 'target', sendTime: 10 }], isEnd: true } }
  const jump = h.ensureMessageLoaded('chat', 'target')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(reads, [])
  h.runtime.update({ status: 'connected' })
  await jump
  assert.deepEqual(reads, ['a'])
  assert.ok(![...timers].some(item => item.ms === 15000), 'the wait is cleared')
})

test('a jump whose page timed out reads it once more when the connection is up, and offline says the server is wanted', async () => {
  const h = setup()
  h.runtime.state.messages.chat = [{ ...h.original, clientMsgID: 'a', sendTime: 30 }]
  h.runtime.state.status = 'connected'
  let calls = 0
  h.client.history = async () => {
    calls++
    if (calls === 1)
      throw exports.historyTimedOut
    return { messageList: [{ ...h.original, clientMsgID: 'target', sendTime: 10 }], isEnd: true }
  }
  await h.ensureMessageLoaded('chat', 'target')
  assert.equal(calls, 2)
  const offline = setup()
  offline.runtime.state.messages.chat = [{ ...offline.original, clientMsgID: 'a', sendTime: 30 }]
  offline.runtime.state.status = 'offline'
  offline.client.history = async () => ({ messageList: [], isEnd: true })
  await assert.rejects(offline.ensureMessageLoaded('chat', 'missing'), /网络/)
})
test('✕ on an uploading attachment shows it failed at once and stops its send', async () => {
  const h = setup()
  let finish
  const stopped = []
  h.client.cancelSend = id => stopped.push(id)
  h.client.send = message => new Promise((resolve, reject) => { finish = () => stopped.includes(message.clientMsgID) ? reject(new Error('canceled')) : resolve({ ...message, status: 2 }) })
  const media = { clientMsgID: 'upload', contentType: 105, sendTime: 1 }
  const sent = h.sendPreparedChecked('chat', media)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'upload').status, 1)
  h.cancelUpload('chat', media)
  assert.deepEqual(stopped, ['upload'])
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'upload').status, 3)
  finish()
  await assert.rejects(sent)
  assert.equal(h.runtime.state.messages.chat.find(item => item.clientMsgID === 'upload').status, 3)
  // Not sending any more: a second ✕ does nothing.
  h.cancelUpload('chat', media)
  assert.deepEqual(stopped, ['upload'])
})

for (const unopened of [true, false])
  test(`a list preview that could not be opened is ${unopened ? 'opened again' : 'left'} once the chat keys are fetched`, async () => {
    const h = setup()
    const handlers = new Map()
    h.client.on = (event, handler) => { handlers.set(event, handler); return () => {} }
    let fetched
    h.client.synchronizeProtectedGroups = () => new Promise(resolve => { fetched = resolve })
    const latest = { clientMsgID: 'first', contentType: 110, ...(unopened ? { encryptedUnavailable: true } : {}) }
    h.runtime.state.conversations = [{ conversationID: 'chat', latestMsg: JSON.stringify(latest) }]
    let refreshes = 0
    const unsubscribe = eventsExports.subscribeEvents(h.client, h.runtime, { refresh: async () => { refreshes++ } }, { logout: async () => {}, epoch: h.runtime.generation })
    // A new device's first sync: the list is decrypted while its chats' keys are still being fetched.
    handlers.get('onSyncServerFinish')()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(refreshes, 1)
    fetched()
    await new Promise(resolve => setTimeout(resolve, 600))
    assert.equal(refreshes, unopened ? 2 : 1)
    unsubscribe()
  })
