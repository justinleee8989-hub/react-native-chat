import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as model from '../domain/model.ts'
import { groupReadCount } from '../messages/presentation.ts'
import { withI18n, zhT } from '../i18n/test-modules.mjs'
import { errorMessage } from '../shared/error-message.ts'
import { ProductError } from '../shared/product-error.ts'

const conversation = { conversationType: 1, conversationID: 'chat-bob', userID: 'bob', showName: 'Bob', unreadCount: 0 }
const message = { clientMsgID: 'offline-1', sendID: 'bob', recvID: 'me', sendTime: 123, status: 2, contentType: 101, textElem: { content: 'While offline' } }
const settle = () => new Promise(resolve => setImmediate(resolve))
function harness (loginResponse = async () => ({ data: { userID: 'me', imToken: 'test-only', chatToken: 'chat-only' } }), options = {}) {
  const effects = []
  let savedSession = options.savedSession || null
  let removeCount = 0
  const otherStorage = new Map(options.snapshotEntries || [])
  const storage = {
    getItem: async key => key === 'openim-example-session-v1' ? savedSession : otherStorage.get(key) ?? null,
    setItem: async (key, value) => { if (key === 'openim-example-session-v1') savedSession = value; else otherStorage.set(key, value) },
    removeItem: async key => { if (key === 'openim-example-session-v1') { savedSession = null; removeCount++ } else otherStorage.delete(key) },
  }
  const events = new Map()
  const eventSubscriptions = new Map()
  let history = []
  let historyCalls = 0
  const client = {
    login: async () => {}, logout: async () => {}, read: async () => {},
    on: (event, handler) => {
      events.set(event, handler)
      const subscriptions = eventSubscriptions.get(event) || new Set()
      subscriptions.add(handler)
      eventSubscriptions.set(event, subscriptions)
      return () => {
        subscriptions.delete(handler)
        if (events.get(event) === handler) events.delete(event)
      }
    },
    conversations: async () => options.conversations || [conversation],
    conversation: async (sourceID, sessionType) => {
      if (!options.lookup) throw new Error('Unexpected single conversation lookup')
      return options.lookup(sourceID, sessionType)
    },
    history: async () => { historyCalls++; return { messageList: history, isEnd: true } },
  }
  const modules = new Map()
  const moduleDisposers = new Map()
  const hotModules = new Map()
  function load (url) {
    if (modules.has(url.href)) return modules.get(url.href)
    const disposeCallbacks = []
    const hot = hotModules.get(url.href) || { data: {} }
    hot.dispose = callback => disposeCallbacks.push(callback)
    hotModules.set(url.href, hot)
    const module = { exports: {}, hot }
    moduleDisposers.set(url.href, disposeCallbacks)
    modules.set(url.href, module.exports)
    const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    })
    runInNewContext(outputText, {
      exports: module.exports, module, AbortController, setTimeout, clearTimeout, TextEncoder,
      ...('isSecureContext' in options ? { isSecureContext: options.isSecureContext } : {}),
      fetch: async url => url.includes('/user/message/history')
        ? ({ ok: true, json: async () => ({ errCode: 0, data: { messages: [], hasMore: false, cursor: '' } }) })
        : url.includes('/user/message/extras') && options.projectionFailure
        ? ({ ok: false, json: async () => ({ errCode: 500, errMsg: 'projection unavailable' }) })
        : ({ ok: true, json: async () => await loginResponse(url) }),
      require: name => {
        if (/shared\/(product-error|error-message)|i18n\/translate/.test(name)) return withI18n()(name)
        if (name === 'react') return { useEffect: effect => effects.push(effect), useRef: value => ({ current: value }), useSyncExternalStore: (_subscribe, snapshot) => snapshot() }
        if (name === 'md5') return () => 'test-only'
        if (name === 'expo-crypto') return { randomUUID: () => 'test-device' }
        if (name.endsWith('/openim/client')) return { client, getEncryptionSession: options.encryption || (async () => { throw new Error('no encryption here') }) }
        if (name.endsWith('/openim/conversation-client')) return { conversationService: options.conversationService || {} }
        if (name === '../config') return { defaultConfig: { chat: 'http://test' }, platformID: options.platformID ?? 5 }
        if (name === '../domain/model') return model
        if (name.endsWith('/storage/attachment-outbox')) return { attachmentOutbox: { load: async () => {
          if (options.outboxFailures > 0) {
            options.outboxFailures--
            throw new Error('unreadable')
          }
          return []
        }, save: async () => {}, remove: async () => {}, retain: async (_scope, _id, media) => media } }
        if (name.endsWith('/storage/message-outbox')) return { messageOutbox: { load: async () => options.held || [], save: async () => {}, remove: async () => {} } }
        if (name.endsWith('/openim/composer-storage')) return { setDraftStorageScope: () => {} }
        if (name.endsWith('/storage/storage')) return { storage }
        // Sealed on the device; the test keeps the home snapshot and the saved logins in the same map.
        if (name.endsWith('/storage/sealed-storage')) return { homeStorage: storage, loginStorage: storage }
        if (name.startsWith('.')) return load(new URL(name.endsWith('.ts') ? name : name + '.ts', url))
        throw new Error(`Unexpected dependency ${name}`)
      },
    })
    return module.exports
  }
  const storeUrl = new URL('./store.ts', import.meta.url)
  const store = load(storeUrl)
  return { store, client, events, storage, snapshotEntries: () => [...otherStorage],
    // The home snapshots alone: other entries (the last account) outlive a sign-out on purpose.
    homeEntries: () => [...otherStorage].filter(([name]) => name.startsWith('openim-home-v1')), savedSession: () => savedSession, removeCount: () => removeCount,
    mount: (target = store) => { target.useOpenIM(); effects.pop()() },
    reloadStore: () => {
      for (const dispose of moduleDisposers.get(storeUrl.href) || []) dispose()
      modules.delete(storeUrl.href)
      return load(storeUrl)
    },
    chatToken: () => modules.get(new URL('../auth/chat-token.ts', import.meta.url).href),
    subscriptionCount: () => [...eventSubscriptions.values()].reduce((count, subscriptions) => count + subscriptions.size, 0),
    setHistory: value => { history = value }, historyCalls: () => historyCalls }
}

test('offline SDK messages update the current chat without leaving it and remain deduplicated', async () => {
  const { store, events } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  store.focusConversation('chat-bob')
  await settle()
  assert.equal(typeof events.get('onRecvOfflineNewMessage'), 'function')
  assert.equal(typeof events.get('onRecvOfflineNewMessages'), 'function')
  events.get('onRecvOfflineNewMessage')(message)
  events.get('onRecvOfflineNewMessages')([message])
  assert.equal(store.useOpenIM().messages['chat-bob'].length, 1)
})

test('sync completion reloads the active conversation history after reconnect', async () => {
  const { store, events, setHistory, historyCalls } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  store.focusConversation('chat-bob')
  await settle()
  setHistory([message])
  events.get('onSyncServerFinish')()
  await settle()
  assert.equal(historyCalls(), 2)
  assert.equal(store.useOpenIM().messages['chat-bob'][0].clientMsgID, 'offline-1')
})

test('foreground recovery coalesces refreshes and reloads history only while the same chat remains active', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  const session = h.store.useOpenIM().session
  const stop = h.store.focusConversation('chat-bob')
  await settle()
  const initialHistoryCalls = h.historyCalls()
  let finishRefresh
  let refreshCalls = 0
  h.client.conversations = () => {
    refreshCalls++
    return new Promise(resolve => { finishRefresh = resolve })
  }

  const first = h.store.resumeConversation('chat-bob', session)
  const second = h.store.resumeConversation('chat-bob', session)
  await Promise.resolve()
  assert.equal(refreshCalls, 1)
  finishRefresh([conversation])
  await Promise.all([first, second])
  assert.equal(h.historyCalls(), initialHistoryCalls + 1)

  let finishStaleRefresh
  h.client.conversations = () => new Promise(resolve => { finishStaleRefresh = resolve })
  const stale = h.store.resumeConversation('chat-bob', session)
  await Promise.resolve()
  stop()
  finishStaleRefresh([conversation])
  await stale
  assert.equal(h.historyCalls(), initialHistoryCalls + 1)
})

test('foreground recovery does not load history into a replacement session', async () => {
  let loginCount = 0
  const h = harness(async () => ({ data: { userID: `account-${++loginCount}`, imToken: 'test-only', chatToken: 'chat-only' } }))
  await h.store.login('first', 'password', { chat: 'http://test' })
  const oldSession = h.store.useOpenIM().session
  h.store.focusConversation('chat-bob')
  await settle()
  let finishOldRefresh
  h.client.conversations = () => new Promise(resolve => { finishOldRefresh = resolve })
  const stale = h.store.resumeConversation('chat-bob', oldSession)
  await Promise.resolve()
  await h.store.logout()
  h.client.conversations = async () => [conversation]
  await h.store.login('second', 'password', { chat: 'http://test' })
  h.store.focusConversation('chat-bob')
  await settle()
  const replacementHistoryCalls = h.historyCalls()
  finishOldRefresh([conversation])
  await stale
  assert.equal(h.store.useOpenIM().session.userID, 'account-2')
  assert.equal(h.historyCalls(), replacementHistoryCalls)
})

test('edits that cannot be fetched at login are not said, and the preview is the SDK\'s', async () => {
  const latest = { clientMsgID: 'latest', status: 2, contentType: 101, textElem: { content: 'original' } }
  const { store } = harness(undefined, {
    conversations: [{ ...conversation, latestMsg: JSON.stringify(latest) }],
    projectionFailure: true,
  })
  await store.login('me', 'password', { chat: 'http://test' })
  await store.refresh()
  const state = store.useOpenIM()
  assert.equal(state.session.userID, 'me')
  assert.equal(state.syncError, '')
  assert.equal(state.error, '')
  assert.equal(JSON.parse(state.conversations[0].latestMsg).textElem.content, 'original')
})

test('attachments that cannot be read back are said until restoring them works, through refreshes and reconnects', async () => {
  const { store, events } = harness(undefined, { outboxFailures: 2 })
  await store.login('me', 'password', { chat: 'http://test' })
  assert.equal(store.useOpenIM().attachmentsUnrestored, true)
  // Not the network's: a refresh or a reconnect does not clear it.
  await store.refresh()
  events.get('onConnectFailed')()
  events.get('onConnectSuccess')()
  assert.equal(store.useOpenIM().attachmentsUnrestored, true)
  await store.retryAttachmentRestore()
  assert.equal(store.useOpenIM().attachmentsUnrestored, true)
  await store.retryAttachmentRestore()
  assert.equal(store.useOpenIM().attachmentsUnrestored, false)
})

test('what failed in a chat is cleared on leaving it', async () => {
  const { store } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  store.reportError(new ProductError('recording.tooShort'))
  store.reportSyncError(new ProductError('sync.chatsFailed'))
  store.dismissError()
  assert.equal(store.useOpenIM().error, '')
  // The chat list's own failure is not the chat's.
  assert.match(errorMessage(store.useOpenIM().syncError, zhT), /会话同步暂时失败/)
})

test('a failed sync is said in the header instead of 同步中, until the next sync finishes', async () => {
  const { store, events } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  events.get('onSyncServerStart')()
  assert.equal(store.useOpenIM().status, 'syncing')
  events.get('onSyncServerFailed')()
  assert.equal(store.useOpenIM().status, 'syncFailed')
  events.get('onSyncServerStart')()
  assert.equal(store.useOpenIM().status, 'syncing')
  events.get('onSyncServerFinish')()
  assert.equal(store.useOpenIM().status, 'connected')
  // Found lost before the SDK said the sync failed: still 未连接.
  events.get('onConnectFailed')()
  events.get('onSyncServerFailed')()
  assert.equal(store.useOpenIM().status, 'offline')
})

test('background failures are said on the chat list, not while offline, and go once connected again', async () => {
  const { store, events } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  store.reportSyncError(new Error('refresh failed'))
  assert.equal(store.useOpenIM().syncError.message, 'refresh failed')
  // What the user does is still said where they did it (the chat), kept apart.
  assert.equal(store.useOpenIM().error, '')
  // Found lost: what failed just before is the same loss, and nothing more is said while offline.
  events.get('onConnectFailed')()
  assert.equal(store.useOpenIM().syncError, '')
  store.reportSyncError(new Error('failed while offline'))
  assert.equal(store.useOpenIM().syncError, '')
  // Offline, a failure of the user's own is said as the connection, unless the app words it itself:
  // a recording too short is not the network's.
  store.reportError(new ProductError('recording.tooShort'))
  assert.match(errorMessage(store.useOpenIM().error, zhT), /录音时间太短/)
  store.reportError(new ProductError('access.youMuted'))
  assert.match(errorMessage(store.useOpenIM().error, zhT), /禁言/)
  store.reportError(new Error('send failed'))
  assert.match(errorMessage(store.useOpenIM().error, zhT), /网络异常/)
  events.get('onConnectSuccess')()
  const state = store.useOpenIM()
  assert.equal(state.status, 'connected')
  assert.equal(state.syncError, '')
  assert.equal(state.error, '')
})

test('a failed send is not said while offline: the message and the header say it, unless the app words it', async () => {
  const { store, events } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  events.get('onConnectFailed')()
  store.reportSendError(new Error('send failed'))
  store.reportSendError(new ProductError('status.offline'))
  assert.equal(store.useOpenIM().error, '')
  store.reportSendError(new ProductError('send.quoteGone'))
  assert.equal(store.useOpenIM().error.key, 'send.quoteGone')
  events.get('onConnectSuccess')()
  store.reportSendError(new Error('send failed'))
  assert.equal(store.useOpenIM().error.message, 'send failed')
})

test('a send the user stopped is not said as a failure', async () => {
  const { store } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  store.reportSendError(new ProductError('send.canceled'))
  assert.equal(store.useOpenIM().error, '')
})

test('a rejected refresh from a previous login cannot change the current account status', async () => {
  let logins = 0
  const h = harness(async () => ({ data: { userID: `account-${++logins}`, imToken: 'test-only', chatToken: 'chat-only' } }))
  await h.store.login('first', 'password', { chat: 'http://test' })
  let rejectRefresh
  h.client.conversations = () => new Promise((_resolve, reject) => { rejectRefresh = reject })
  let staleErrorReported = false
  const staleRefresh = h.store.refresh().catch(error => {
    staleErrorReported = true
    h.store.reportError(error)
  })
  await Promise.resolve()
  await h.store.logout()
  h.client.conversations = async () => [conversation]
  await h.store.login('second', 'password', { chat: 'http://test' })
  const before = h.store.useOpenIM()
  rejectRefresh(new Error('old account network failure'))
  await staleRefresh
  const after = h.store.useOpenIM()
  assert.equal(after.session.userID, 'account-2')
  assert.equal(after.status, before.status)
  assert.equal(after.error, before.error)
  assert.equal(staleErrorReported, false)
})

test('a stale restore refresh cannot clear the busy state of a new login', async () => {
  let loginCount = 0
  let finishSecondLogin
  const h = harness(async () => {
    if (++loginCount === 1)
      return { data: { userID: 'first', imToken: 'test-only', chatToken: 'chat-only' } }
    return new Promise(resolve => { finishSecondLogin = resolve })
  })
  await h.store.login('first', 'password', { chat: 'http://test' })
  let rejectRefresh
  h.client.conversations = () => new Promise((_resolve, reject) => { rejectRefresh = reject })
  const staleRetry = h.store.retryRestore()
  await Promise.resolve()
  await h.store.logout()
  h.client.conversations = async () => [conversation]
  const newLogin = h.store.login('second', 'password', { chat: 'http://test' })
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(h.store.useOpenIM().busy, true)
  rejectRefresh(new Error('old refresh failed'))
  await staleRetry
  assert.equal(h.store.useOpenIM().busy, true)
  finishSecondLogin({ data: { userID: 'second', imToken: 'test-only', chatToken: 'chat-only' } })
  await newLogin
  assert.equal(h.store.useOpenIM().session.userID, 'second')
})


test('media upload failure keeps one retryable message and progress events update the official ring', async () => {
  const { store, client, events } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  const media = { ...message, clientMsgID: 'upload-1', sendID: 'me', recvID: 'bob', contentType: 105, fileElem: { fileName: 'report.pdf', filePath: 'blob:local' } }
  client.createMedia = async () => media
  let attempts = 0
  client.send = async outgoing => {
    attempts++
    events.get('onProgress')({ clientMsgID: outgoing.clientMsgID, progress: 42 })
    assert.equal(store.useOpenIM().messages['chat-bob'][0].uploadProgress, 42)
    if (attempts === 1) throw new Error('Upload disconnected')
    return { ...outgoing, status: 2, fileElem: { ...outgoing.fileElem, sourceUrl: 'https://storage/report.pdf' } }
  }
  await assert.rejects(store.sendMedia('chat-bob', { type: 'file', uri: 'blob:local' }), /Upload disconnected/)
  const failed = store.useOpenIM().messages['chat-bob'][0]
  assert.equal(failed.status, 3)
  assert.equal(failed.fileElem.filePath, 'blob:local')
  await store.retryMessage('chat-bob', failed)
  assert.equal(attempts, 2)
  assert.equal(store.useOpenIM().messages['chat-bob'].length, 1)
  assert.equal(store.useOpenIM().messages['chat-bob'][0].status, 2)
  assert.equal(store.useOpenIM().messages['chat-bob'][0].fileElem.sourceUrl, 'https://storage/report.pdf')
})

test('a failed send said while connected is taken down by the next send that succeeds, and nothing else is', async () => {
  const { store, client } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  let fail = true
  client.send = async outgoing => {
    if (fail) throw new Error('connection dropped')
    return { ...outgoing, status: 2 }
  }
  await store.retryMessage('chat-bob', message)
  assert.equal(store.useOpenIM().error.message, 'connection dropped')
  fail = false
  await store.retryMessage('chat-bob', { ...message, status: 3 })
  assert.equal(store.useOpenIM().error, '')
  // Another failure on the banner is not the send's to take down.
  store.reportError(new Error('profile save failed'))
  await store.retryMessage('chat-bob', { ...message, status: 3 })
  assert.equal(store.useOpenIM().error.message, 'profile save failed')
})

test('duplicate retry taps do not issue concurrent SDK sends', async () => {
  const { store, client } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  let finish
  let calls = 0
  client.send = async outgoing => { calls++; await new Promise(resolve => { finish = resolve }); return { ...outgoing, status: 2 } }
  const first = store.retryMessage('chat-bob', message)
  await store.retryMessage('chat-bob', message)
  assert.equal(calls, 1)
  finish()
  await first
})


test('a sign-out that waited on its listeners leaves a session started meanwhile alone', async () => {
  let logins = 0
  const h = harness(async () => ({ data: { userID: `account-${++logins}`, imToken: 'test-only', chatToken: 'chat-only' } }))
  await h.store.login('first', 'password', { chat: 'http://test' })
  let release
  h.store.onSigningOut(() => new Promise(resolve => { release = resolve }))
  const first = h.store.logout()
  await settle()
  await h.store.logout(undefined, { keepEncryptionDevice: true })
  await h.store.login('second', 'password', { chat: 'http://test' })
  release()
  assert.equal(await first, false)
  assert.equal(h.store.useOpenIM().session.userID, 'account-2')
})

test('logout during pending HTTP login prevents late response from resurrecting session', async () => {
  let finish
  const response = new Promise(resolve => { finish = resolve })
  const { store } = harness(() => response)
  const login = store.login('me', 'password', { chat: 'http://test' })
  await settle()
  await store.logout()
  finish({ data: { userID: 'me', imToken: 'late', chatToken: 'late-chat' } })
  await login
  assert.equal(store.useOpenIM().session, undefined)
})


test('late restore cannot revive a logged out account', async () => {
  const h = harness()
  let finish
  h.storage.getItem = () => new Promise(resolve => { finish = resolve })
  h.mount()
  await h.store.logout()
  finish(JSON.stringify({ session: { userID: 'old', imToken: 'old' }, config: { chat: 'http://test' } }))
  await settle()
  assert.equal(h.store.useOpenIM().session, undefined)
})

test('storage removal failure does not skip SDK logout', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  let calls = 0
  h.storage.removeItem = async () => { throw new Error('storage unavailable') }
  h.client.logout = async () => { calls++ }
  await h.store.logout()
  assert.equal(calls, 1)
  assert.equal(h.store.useOpenIM().session, undefined)
})

test('store module reload restores the session without duplicating SDK event subscriptions', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  let releaseStaleRefresh
  const conversations = h.client.conversations
  h.client.conversations = () => new Promise(resolve => { releaseStaleRefresh = resolve })
  const staleRetry = h.store.retryRestore()
  await settle()
  assert.equal(h.store.useOpenIM().busy, true)
  const beforeReload = h.store.useOpenIM()
  const subscriptionsBeforeReload = h.subscriptionCount()
  assert.ok(subscriptionsBeforeReload > 0)

  const reloadedStore = h.reloadStore()
  const beforeRestoreMount = reloadedStore.useOpenIM()
  assert.equal(beforeRestoreMount.session?.userID, beforeReload.session?.userID,
    'the replacement store must expose the previous session before restore runs')
  assert.equal(beforeRestoreMount.status, beforeReload.status)
  assert.equal(beforeRestoreMount.busy, false, 'a disposed busy operation must not block the new restore')
  assert.deepEqual(beforeRestoreMount.conversations, beforeReload.conversations)
  assert.deepEqual(beforeRestoreMount.messages, beforeReload.messages)

  h.client.conversations = conversations
  h.mount(reloadedStore)
  await settle()
  await settle()
  assert.equal(reloadedStore.useOpenIM().session?.userID, 'me')
  assert.equal(reloadedStore.useOpenIM().busy, false, 'restore must finish without waiting for the stale request')
  releaseStaleRefresh([conversation])
  await staleRetry
  assert.equal(reloadedStore.useOpenIM().busy, false, 'the stale retry must not change the new store busy state')
  assert.equal(h.subscriptionCount(), subscriptionsBeforeReload,
    'the previous module must release its subscriptions before the reloaded store subscribes')
})

test('a chat token the chat server refuses signs out, unless it is an earlier sign-in\'s', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  await settle()
  h.chatToken().reportChatTokenError('chat-before', 1501)
  await settle()
  assert.equal(h.store.useOpenIM().session?.userID, 'me')
  h.chatToken().reportChatTokenError('chat-only', 1501)
  await settle()
  await settle()
  assert.equal(h.store.useOpenIM().session, undefined)
  assert.equal(h.store.useOpenIM().error.key, 'session.expired')
})

test('a reloaded store stops watching for refused chat tokens', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  const reloaded = h.reloadStore()
  h.mount(reloaded)
  await settle()
  await settle()
  // Only the replacement signs out: the old store's listener is gone with it.
  const logouts = []
  const logout = h.client.logout
  h.client.logout = async () => { logouts.push(1); await logout() }
  h.chatToken().reportChatTokenError('chat-only', 1501)
  await settle()
  await settle()
  assert.equal(reloaded.useOpenIM().session, undefined)
  assert.equal(logouts.length, 1)
})

test('store module disposal clears subscriptions and fences an in-flight SDK login', async () => {
  const h = harness()
  let loginStarted
  let finishSDKLogin
  const started = new Promise(resolve => { loginStarted = resolve })
  h.client.login = () => {
    loginStarted()
    return new Promise(resolve => { finishSDKLogin = resolve })
  }
  const oldStore = h.store
  const pendingLogin = oldStore.login('me', 'password', { chat: 'http://test' })
  await started
  assert.ok(h.subscriptionCount() > 0)

  h.reloadStore()
  assert.equal(h.subscriptionCount(), 0, 'dispose must release the old store event subscriptions')
  finishSDKLogin()
  await pendingLogin
  assert.equal(oldStore.useOpenIM().session, undefined, 'a login from a disposed module must not revive its old session')
})

test('opening an empty new conversation does not mark nonexistent server history read', async () => {
  const { store, client } = harness()
  let reads = 0
  client.read = async () => { reads++; throw new Error('1004 RecordNotFoundError') }
  await store.login('me', 'password', { chat: 'http://test' })
  store.focusConversation('chat-bob')
  await settle()
  assert.equal(reads, 0)
  assert.equal(errorMessage(store.useOpenIM().error, zhT), '')
})

test('checked call invite send rejects when SDK send fails', async () => {
  const { store, client } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  client.conversation = async () => conversation
  client.createText = async text => ({ ...message, clientMsgID: 'invite-1', textElem: { content: text } })
  client.send = async () => { throw new Error('group send denied') }
  await assert.rejects(store.sendTextChecked('chat-bob', '[call invite]'), /group send denied/)
  assert.equal(store.useOpenIM().messages['chat-bob'].find(item => item.clientMsgID === 'invite-1').status, 3)
})

test('a message the peer refused says why under itself only: not a friend (1303) or blocked (1302), and a later failure forgets it', async () => {
  const { store, client } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  client.conversation = async () => conversation
  client.createText = async text => ({ ...message, clientMsgID: 'refused-1', textElem: { content: text } })
  const failed = () => store.useOpenIM().messages['chat-bob'].find(item => item.clientMsgID === 'refused-1')
  client.send = async () => { throw Object.assign(new Error('not friend'), { errCode: 1303 }) }
  // The composer reports what the send threw (useChatSend): not on the chat's banner.
  await store.sendTextChecked('chat-bob', 'hello').catch(store.reportSendError)
  assert.equal(failed().status, 3)
  assert.equal(failed().sendRefused, 1303)
  assert.equal(store.useOpenIM().error, '')
  client.send = async () => { throw Object.assign(new Error('blocked'), { code: 1302 }) }
  await store.retryMessage('chat-bob', failed())
  assert.equal(failed().status, 3)
  assert.equal(failed().sendRefused, 1302)
  assert.equal(store.useOpenIM().error, '')
  client.send = async () => { throw new Error('network') }
  await store.retryMessage('chat-bob', failed())
  assert.equal(failed().sendRefused, undefined)
  assert.notEqual(store.useOpenIM().error, '')
})

test('checked call invite send resolves only after SDK delivery succeeds', async () => {
  const { store, client } = harness()
  await store.login('me', 'password', { chat: 'http://test' })
  client.conversation = async () => conversation
  client.createText = async text => ({ ...message, clientMsgID: 'invite-2', textElem: { content: text } })
  let sends = 0
  client.send = async outgoing => { sends++; return { ...outgoing, status: 2 } }
  await store.sendTextChecked('chat-bob', '[call invite]')
  assert.equal(sends, 1)
  assert.equal(store.useOpenIM().messages['chat-bob'].find(item => item.clientMsgID === 'invite-2').status, 2)
})

test('retrying a call invitation checks server authority before sending it', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  let sends = 0
  h.client.send = async outgoing => { sends++; return { ...outgoing, status: 2 } }
  const invite = { ...message, clientMsgID: 'old-call-invite', sendID: 'me', recvID: 'bob', status: 3,
    textElem: { content: '[OpenIM 通话邀请] {"room":"imcall-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","expires":9999999999999}' } }
  await h.store.retryMessage('chat-bob', invite)
  assert.equal(sends, 0)
  assert.equal(h.store.useOpenIM().messages['chat-bob'].find(item => item.clientMsgID === invite.clientMsgID).status, 3)
  assert.match(errorMessage(h.store.useOpenIM().error, zhT), /通话服务不可用/)
})

test('a network failure at SDK login keeps the user in the app and reconnects on retry', async () => {
  const h = harness()
  let attempts = 0
  h.client.login = async () => { if (++attempts === 1) throw new Error('connection refused') }
  await h.store.login('me', 'password', { chat: 'http://test' })
  const state = h.store.useOpenIM()
  assert.equal(state.session.userID, 'me')
  assert.equal(state.offline, true)
  assert.equal(state.status, 'offline')
  assert.equal(state.error, '')
  assert.equal(state.busy, false)
  assert.ok(h.savedSession())
  assert.equal(h.removeCount(), 0)
  // A pull or the chat list's sync goes through refresh, which reconnects while offline.
  await h.store.refresh()
  assert.equal(attempts, 2)
  assert.equal(h.store.useOpenIM().offline, false)
  assert.equal(h.store.useOpenIM().status, 'connected')
  assert.equal(h.store.useOpenIM().session.userID, 'me')
  assert.equal(h.removeCount(), 0)
  await h.store.logout()
})

test('cold restore without a reachable server opens on the cached list and reconnects by itself', async () => {
  const first = harness()
  await first.store.login('me', 'password', { chat: 'http://test' })
  await new Promise(resolve => setTimeout(resolve, 300))
  const second = harness(undefined, { savedSession: first.savedSession(), snapshotEntries: first.snapshotEntries() })
  let attempts = 0
  second.client.login = async () => { if (++attempts === 1) throw new Error('network request failed') }
  second.mount()
  await settle()
  const offline = second.store.useOpenIM()
  assert.equal(offline.initialized, true)
  assert.equal(offline.session.userID, 'me')
  assert.equal(offline.offline, true)
  assert.equal(offline.conversations[0].conversationID, 'chat-bob')
  // The first automatic retry is 2s later.
  await new Promise(resolve => setTimeout(resolve, 2200))
  assert.equal(attempts, 2)
  assert.equal(second.store.useOpenIM().offline, false)
  assert.equal(second.store.useOpenIM().status, 'connected')
  await second.store.logout()
})

test('a cold restore whose SDK login is slow opens on the cached list, and carries on when it finishes', async () => {
  const first = harness()
  await first.store.login('me', 'password', { chat: 'http://test' })
  await new Promise(resolve => setTimeout(resolve, 300))
  const second = harness(undefined, { savedSession: first.savedSession(), snapshotEntries: first.snapshotEntries() })
  let attempts = 0
  let finishLogin
  let conversationReads = 0
  // The login hangs (a network that answers nothing) until the network comes back.
  second.client.login = () => { attempts++; return new Promise(resolve => { finishLogin = resolve }) }
  const conversations = second.client.conversations
  second.client.conversations = async offset => { conversationReads++; return conversations(offset) }
  second.mount()
  await settle()
  assert.equal(second.store.useOpenIM().initialized, false)
  await new Promise(resolve => setTimeout(resolve, 5100))
  const waiting = second.store.useOpenIM()
  assert.equal(waiting.initialized, true)
  assert.equal(waiting.busy, false)
  assert.equal(waiting.offline, true)
  assert.equal(waiting.session.userID, 'me')
  assert.equal(waiting.conversations[0].conversationID, 'chat-bob')
  // Nothing to read while the SDK is still signing in, and no second login on top of it.
  await second.store.refresh()
  assert.equal(conversationReads, 0)
  second.store.resumeConnection()
  await settle()
  assert.equal(attempts, 1)
  // The same login finishing is the connection: no retry to wait for.
  finishLogin()
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(attempts, 1)
  assert.equal(second.store.useOpenIM().offline, false)
  assert.equal(second.store.useOpenIM().status, 'connected')
  await second.store.logout()
})

test('back in the front, an offline app reconnects at once, and a connection left a while is opened again', async () => {
  const first = harness()
  await first.store.login('me', 'password', { chat: 'http://test' })
  await new Promise(resolve => setTimeout(resolve, 300))
  const second = harness(undefined, { savedSession: first.savedSession(), snapshotEntries: first.snapshotEntries() })
  let fail = true
  let nudges = 0
  second.client.login = async () => {
    if (fail)
      throw new Error('network request failed')
  }
  second.client.networkChanged = async () => { nudges++ }
  second.mount()
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(second.store.useOpenIM().offline, true)
  fail = false
  second.store.resumeConnection(500)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(second.store.useOpenIM().offline, false)
  assert.equal(second.store.useOpenIM().status, 'connected')
  // A connection the SDK has not called open is left to it: it closes only an open one.
  assert.equal(nudges, 0)
  second.events.get('onConnectSuccess')()
  // Back after a moment, the open connection is trusted; after a while away, it is opened again.
  second.store.resumeConnection(2000)
  assert.equal(nudges, 0)
  second.store.resumeConnection(60000)
  assert.equal(nudges, 1)
  await second.store.logout()
})

test('a connection still not through after 10s is said as 未连接 everywhere, until it succeeds', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  h.events.get('onConnecting')()
  assert.equal(h.store.useOpenIM().status, 'connecting')
  await new Promise(resolve => setTimeout(resolve, 9800))
  assert.equal(h.store.useOpenIM().status, 'connecting')
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(h.store.useOpenIM().status, 'offline')
  // The SDK trying again does not turn it back into 连接中.
  h.events.get('onConnecting')()
  assert.equal(h.store.useOpenIM().status, 'offline')
  h.events.get('onConnectSuccess')()
  assert.equal(h.store.useOpenIM().status, 'connected')
  await h.store.logout()
})

test('a refresh answered from the SDK database does not say connected while the SDK is still connecting', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  // A server that never answers: the SDK says it is connecting, and nothing after.
  h.events.get('onConnecting')()
  await h.store.refresh()
  assert.equal(h.store.useOpenIM().status, 'connecting')
  h.events.get('onConnectSuccess')()
  await h.store.refresh()
  assert.equal(h.store.useOpenIM().status, 'connected')
  await h.store.logout()
})

test('a lost connection says only that the network is down until the SDK connects again', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  assert.equal(h.store.useOpenIM().status, 'connected')
  h.events.get('onConnectFailed')()
  assert.equal(h.store.useOpenIM().status, 'offline')
  // The SDK's own retries and a refresh answered from its local database leave it up.
  h.events.get('onConnecting')()
  await h.store.refresh()
  assert.equal(h.store.useOpenIM().status, 'offline')
  assert.equal(h.store.useOpenIM().session.userID, 'me')
  // An action failing meanwhile says the same, not its own generic error.
  h.store.reportError(new Error('sdk not login'))
  assert.equal(errorMessage(h.store.useOpenIM().error, zhT), '网络异常，无法连接服务器')
  h.events.get('onConnectSuccess')()
  assert.equal(h.store.useOpenIM().status, 'connected')
  h.store.reportError(new Error('sdk not login'))
  assert.equal(errorMessage(h.store.useOpenIM().error, zhT), '操作失败，请稍后重试')
  await h.store.logout()
})

test('a reconnect refused for a kicked token stops retrying and signs out to the login page', async () => {
  const h = harness()
  let attempts = 0
  h.client.login = async () => {
    attempts++
    throw attempts === 1 ? new Error('connection refused') : Object.assign(new Error('token kicked'), { code: '1506' })
  }
  await h.store.login('me', 'password', { chat: 'http://test' })
  assert.equal(h.store.useOpenIM().offline, true)
  await h.store.refresh()
  assert.equal(attempts, 2)
  assert.equal(h.store.useOpenIM().session, undefined)
  assert.equal(h.store.useOpenIM().offline, false)
  assert.equal(errorMessage(h.store.useOpenIM().error, zhT), '登录已失效，请重新登录')
  assert.equal(h.store.useOpenIM().lastAccount.account, 'me')
  assert.equal(h.savedSession(), null)
  // No retry is left scheduled.
  await new Promise(resolve => setTimeout(resolve, 2200))
  assert.equal(attempts, 2)
})

test('signing out while offline stops reconnecting', async () => {
  const h = harness()
  let attempts = 0
  h.client.login = async () => { attempts++; throw new Error('connection refused') }
  await h.store.login('me', 'password', { chat: 'http://test' })
  assert.equal(h.store.useOpenIM().offline, true)
  await h.store.logout()
  assert.equal(h.store.useOpenIM().offline, false)
  await new Promise(resolve => setTimeout(resolve, 2200))
  assert.equal(attempts, 1)
  assert.equal(h.store.useOpenIM().session, undefined)
})

test('explicit expired or invalid OpenIM login tokens clear saved credentials', async () => {
  const h = harness()
  let logouts = 0
  h.client.login = async () => { throw Object.assign(new Error('token rejected'), { code: '1502' }) }
  h.client.logout = async () => { logouts++ }
  await h.store.login('me', 'password', { chat: 'http://test' })
  assert.equal(h.store.useOpenIM().session, undefined)
  assert.equal(h.savedSession(), null)
  assert.equal(h.removeCount(), 1)
  assert.equal(logouts, 1)
  assert.equal(errorMessage(h.store.useOpenIM().error, zhT), '登录已失效，请重新登录')
  // The login page is filled in with the account, so only the password is asked.
  assert.equal(h.store.useOpenIM().lastAccount.account, 'me')
})

test('temporary conversation refresh failure preserves saved login for retry', async () => {
  const h = harness()
  let refreshes = 0
  let logins = 0
  let logouts = 0
  h.client.login = async () => { logins++ }
  h.client.logout = async () => { logouts++ }
  h.client.conversations = async () => { if (++refreshes === 1) throw new Error('server unavailable'); return [conversation] }
  await h.store.login('me', 'password', { chat: 'http://test' })
  assert.equal(h.store.useOpenIM().session.userID, 'me')
  assert.equal(h.store.useOpenIM().status, 'syncFailed')
  assert.equal(logins, 1)
  assert.equal(logouts, 0)
  assert.equal(typeof h.events.get('onConnectSuccess'), 'function')
  assert.ok(h.savedSession())
  assert.equal(h.removeCount(), 0)
  await h.store.retryRestore()
  assert.equal(h.store.useOpenIM().session.userID, 'me')
  assert.equal(h.removeCount(), 0)
  assert.equal(logins, 1)
  assert.equal(logouts, 0)
  assert.equal(h.store.useOpenIM().status, 'connected')
})

test('explicit invalid-token event clears saved login', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  assert.ok(h.savedSession())
  h.events.get('onUserTokenInvalid')()
  await settle()
  assert.equal(h.store.useOpenIM().session, undefined)
  assert.equal(h.savedSession(), null)
  assert.equal(h.removeCount(), 1)
  assert.equal(h.store.useOpenIM().lastAccount.account, 'me')
})

test('a tab signed out by another sign-in says so after the web reload, once', async () => {
  const first = harness()
  await first.store.login('me', 'password', { chat: 'http://test' })
  first.events.get('onKickedOffline')()
  await settle()
  assert.equal(first.store.useOpenIM().session, undefined)
  assert.match(errorMessage(first.store.useOpenIM().error, zhT), /其他设备或浏览器标签页登录了，或被另一台已登录的设备移出/)
  // The page reloads: a fresh store over the same tab storage.
  const reloaded = harness(undefined, { snapshotEntries: first.snapshotEntries() })
  reloaded.mount()
  await settle()
  assert.match(errorMessage(reloaded.store.useOpenIM().error, zhT), /其他设备或浏览器标签页登录了，或被另一台已登录的设备移出/)
  const again = harness(undefined, { snapshotEntries: reloaded.snapshotEntries() })
  again.mount()
  await settle()
  assert.equal(errorMessage(again.store.useOpenIM().error, zhT), '')
})

test('an expired login is not reported as a sign-in elsewhere', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  h.events.get('onUserTokenExpired')()
  await settle()
  assert.equal(errorMessage(h.store.useOpenIM().error, zhT), '登录已失效，请重新登录')
})

test('read receipts update only the matching outgoing message and never mark partial group reads as fully read', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  const group = { conversationID: 'group-chat', groupID: 'group-1', showName: 'Group', unreadCount: 0 }
  const otherGroup = { conversationID: 'other-group-chat', groupID: 'group-2', showName: 'Other', unreadCount: 0 }
  h.events.get('onConversationChanged')([group, otherGroup])
  const sentC2C = { ...message, clientMsgID: 'sent-c2c', sendID: 'me', recvID: 'bob', groupID: '', status: 2, isRead: false }
  const sentGroup = { ...message, clientMsgID: 'sent-group', sendID: 'me', recvID: '', groupID: 'group-1', status: 2, isRead: false }
  const sentOtherGroup = { ...message, clientMsgID: 'sent-other-group', sendID: 'me', recvID: '', groupID: 'group-2', status: 2, isRead: false }
  h.events.get('onRecvNewMessages')([sentC2C, sentGroup, sentOtherGroup])
  h.events.get('onRecvC2CReadReceipt')([
    { userID: 'mallory', groupID: '', msgIDList: ['sent-c2c'], sessionType: 1 },
  ])
  assert.equal(h.store.useOpenIM().messages['chat-bob'].find(item => item.clientMsgID === 'sent-c2c').isRead, false)
  h.events.get('onRecvC2CReadReceipt')([
    { userID: 'bob', groupID: '', msgIDList: ['sent-c2c'], sessionType: 1 },
  ])
  assert.equal(h.store.useOpenIM().messages['chat-bob'].find(item => item.clientMsgID === 'sent-c2c').isRead, true)
  h.events.get('onRecvGroupReadReceipt')({ conversationID: 'group-chat', groupMessageReadInfo: [
    { clientMsgID: 'sent-group', hasReadCount: 1, unreadCount: 2, readMembers: [{ userID: 'alice' }] },
  ] })
  assert.equal(h.store.useOpenIM().messages['group-chat'].find(item => item.clientMsgID === 'sent-group').isRead, false)
  assert.equal(h.store.useOpenIM().messages['other-group-chat'].find(item => item.clientMsgID === 'sent-other-group').isRead, false)
  h.events.get('onRecvGroupReadReceipt')({ conversationID: 'group-chat', groupMessageReadInfo: [
    { clientMsgID: 'sent-group', hasReadCount: 3, unreadCount: 0, readMembers: [{ userID: 'alice' }, { userID: 'bob' }, { userID: 'carol' }] },
  ] })
  assert.equal(h.store.useOpenIM().messages['group-chat'].find(item => item.clientMsgID === 'sent-group').isRead, true)
})

test('authoritative group reader details synchronize the matching cached message count', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  const group = { conversationID: 'group-chat', groupID: 'group-1', showName: 'Group', unreadCount: 0 }
  h.events.get('onConversationChanged')([group])
  const sent = { ...message, clientMsgID: 'sent-group', sendID: 'me', recvID: '', groupID: 'group-1', status: 2 }
  h.events.get('onRecvNewMessages')([sent])

  h.store.syncMessageReaders('group-chat', 'sent-group', 1, 0)

  const cached = h.store.useOpenIM().messages['group-chat'].find(item => item.clientMsgID === 'sent-group')
  assert.equal(groupReadCount(cached, h.store.useOpenIM().messageReadInfo['group-chat']['sent-group'].readCount), 1)
  h.setHistory([{ ...sent, attachedInfoElem: { groupHasReadInfo: { hasReadCount: 0, unreadCount: 3 } }, isRead: false }])
  await h.store.loadHistory('group-chat')
  const restored = h.store.useOpenIM().messages['group-chat'].find(item => item.clientMsgID === 'sent-group')
  const authoritative = h.store.useOpenIM().messageReadInfo['group-chat']['sent-group'].readCount
  assert.equal(groupReadCount(restored), 0)
  assert.equal(groupReadCount(restored, authoritative), 1)
  assert.equal(restored.isRead, false)
  assert.equal((h.store.useOpenIM().messages['chat-bob'] || []).some(item => item.clientMsgID === 'sent-group'), false)
})

test('a group chat trimmed behind another page keeps the read counts of the messages it keeps', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  h.events.get('onConversationChanged')([{ conversationID: 'group-chat', groupID: 'group-1', showName: 'Group', unreadCount: 0 }])
  const leave = h.store.focusConversation('group-chat')
  const rows = Array.from({ length: 40 }, (_, i) => ({ ...message, clientMsgID: `g-${i}`, sendID: 'me', recvID: '', groupID: 'group-1', status: 2, sendTime: 1000 + i }))
  h.events.get('onRecvNewMessages')(rows)
  h.store.syncMessageReaders('group-chat', 'g-39', 1, 0)
  h.store.syncMessageReaders('group-chat', 'g-0', 1, 0)
  assert.equal(h.store.useOpenIM().messages['group-chat'].length, 40)
  await new Promise(resolve => setTimeout(resolve, 50))
  // A call page over the chat: the group is no longer the open chat, and a call record lands elsewhere.
  leave()
  h.events.get('onRecvNewMessages')([{ ...message, clientMsgID: 'call-record' }])
  const state = h.store.useOpenIM()
  assert.equal(state.messages['group-chat'].length, 30)
  assert.equal(state.messageReadInfo['group-chat']['g-39'].readCount, 1)
  assert.equal(state.messageReadInfo['group-chat']['g-0'], undefined)
})

test('a stale reader request cannot overwrite a newer SDK receipt for the same message', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  h.events.get('onConversationChanged')([{ conversationID: 'group-chat', groupID: 'group-1', showName: 'Group', unreadCount: 0 }])
  h.events.get('onRecvNewMessages')([{ ...message, clientMsgID: 'sent-group', sendID: 'me', recvID: '', groupID: 'group-1', status: 2 }])
  h.store.syncMessageReaders('group-chat', 'sent-group', 2, 0)
  const receiptState = h.store.useOpenIM().messageReadInfo['group-chat']['sent-group']

  h.store.syncMessageReaders('group-chat', 'sent-group', 1, 2, {
    readInfo: undefined,
    userID: 'me',
    imToken: 'test-only',
    chatToken: 'chat-only',
  })

  assert.equal(h.store.useOpenIM().messageReadInfo['group-chat']['sent-group'], receiptState)
  assert.equal(h.store.useOpenIM().messageReadInfo['group-chat']['sent-group'].readCount, 2)
  assert.equal(h.store.useOpenIM().messageReadInfo['group-chat']['sent-group'].unreadCount, 0)
})

test('a chat server group read notice asks the open group chat to refresh its read count', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  h.events.get('onConversationChanged')([{ conversationID: 'group-chat', groupID: 'group-1', showName: 'Group', unreadCount: 0 }])
  const notice = (conversationID) => JSON.stringify({ key: 'group_read_progress', data: JSON.stringify({ conversationID, readerID: 'bob', hasReadSeq: 3 }) })

  h.events.get('onRecvCustomBusinessMessage')(notice('group-chat'))
  assert.equal(h.store.useOpenIM().readersChanged?.['group-chat'], undefined, 'not a group conversation ID')

  h.events.get('onConversationChanged')([{ conversationID: 'sg_group-1', groupID: 'group-1', showName: 'Group', unreadCount: 0 }])
  h.events.get('onRecvCustomBusinessMessage')(notice('sg_group-1'))
  h.events.get('onRecvCustomBusinessMessage')(notice('sg_group-1'))
  assert.equal(h.store.useOpenIM().readersChanged['sg_group-1'], 2)
  h.events.get('onRecvCustomBusinessMessage')(notice('sg_unknown'))
  assert.equal(h.store.useOpenIM().readersChanged['sg_unknown'], undefined)
})

test('the same read counts leave the store state untouched', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  h.events.get('onConversationChanged')([{ conversationID: 'group-chat', groupID: 'group-1', showName: 'Group', unreadCount: 0 }])
  h.events.get('onRecvNewMessages')([{ ...message, clientMsgID: 'sent-group', sendID: 'me', recvID: '', groupID: 'group-1', status: 2 }])
  h.store.syncMessageReaders('group-chat', 'sent-group', 1, 1)
  const before = h.store.useOpenIM()

  h.store.syncMessageReaders('group-chat', 'sent-group', 1, 1)
  assert.equal(h.store.useOpenIM(), before)

  h.store.syncMessageReaders('group-chat', 'sent-group', 2, 0)
  assert.equal(h.store.useOpenIM().messageReadInfo['group-chat']['sent-group'].readCount, 2)
})


test('session initialization waits for storage before allowing an unauthenticated redirect', async () => {
  const h = harness()
  let finishRead
  // Hold only the saved-session read: after it the store also reads the sign-out reason, and a
  // stub that never answers that one kept initialization pending forever.
  const getItem = h.storage.getItem
  h.storage.getItem = key => key === 'openim-example-session-v1' ? new Promise(resolve => { finishRead = resolve }) : getItem(key)
  assert.equal(h.store.useOpenIM().initialized, false)
  h.mount()
  assert.equal(h.store.useOpenIM().initialized, false)
  assert.equal(h.store.useOpenIM().busy, true)
  finishRead(null)
  await settle()
  assert.equal(h.store.useOpenIM().initialized, true)
  assert.equal(h.store.useOpenIM().busy, false)
  assert.equal(h.store.useOpenIM().session, undefined)
})

test('an unreadable saved login is read again once, then leaves the plain login page', async () => {
  const h = harness()
  let reads = 0
  h.storage.getItem = async key => {
    if (key === 'openim-example-session-v1')
      reads++
    throw new Error('storage unavailable')
  }
  h.mount()
  await settle()
  assert.equal(reads, 2)
  assert.equal(h.store.useOpenIM().initialized, true)
  assert.equal(h.store.useOpenIM().busy, false)
  assert.equal(h.store.useOpenIM().session, undefined)
  assert.equal(errorMessage(h.store.useOpenIM().error, zhT), '无法读取已保存的登录信息，请重新登录')
})

test('the last account survives a manual sign-out and a cold start, to fill the login page', async () => {
  const first = harness()
  await first.store.login('alice@example.com', 'password', { chat: 'http://test' })
  await first.store.logout()
  assert.equal(first.store.useOpenIM().lastAccount.account, 'alice@example.com')
  const second = harness(undefined, { snapshotEntries: first.snapshotEntries() })
  second.mount()
  await settle()
  assert.equal(second.store.useOpenIM().session, undefined)
  assert.equal(JSON.stringify(second.store.useOpenIM().lastAccount), JSON.stringify({ account: 'alice@example.com' }))
})


test('cold restore displays an account snapshot without treating it as authenticated', async () => {
  const first = harness()
  await first.store.login('me', 'password', { chat: 'http://test' })
  await new Promise(resolve => setTimeout(resolve, 300))
  const second = harness(undefined, { savedSession: first.savedSession(), snapshotEntries: first.snapshotEntries() })
  let completeLogin
  second.client.login = () => new Promise(resolve => { completeLogin = resolve })
  second.mount()
  await settle()
  const pending = second.store.useOpenIM()
  assert.equal(pending.session, undefined)
  assert.equal(pending.startupSnapshot.conversations[0].conversationID, 'chat-bob')
  completeLogin()
  await settle()
  assert.equal(second.store.useOpenIM().session.userID, 'me')
  assert.equal(second.store.useOpenIM().startupSnapshot, undefined)
  await second.store.logout()
  assert.equal(second.homeEntries().length, 0)
})

test('store deletion returns only after the persisted home snapshot excludes the conversation', async () => {
  const qa = harness(undefined, { conversationService: { remove: async () => {} } })
  await qa.store.login('me', 'password', { chat: 'http://test' })
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(JSON.parse(qa.homeEntries()[0][1]).conversations.length, 1)
  await qa.store.removeConversations(['chat-bob'])
  assert.equal(qa.store.useOpenIM().conversations.length, 0)
  assert.equal(JSON.parse(qa.homeEntries()[0][1]).conversations.length, 0)
})

test('a login saved with another server is restored against the built-in one', async () => {
  const first = harness()
  await first.store.login('me', 'password')
  const saved = JSON.parse(first.savedSession())
  saved.config = { chat: 'http://old-server', api: 'http://old-server', ws: 'ws://old-server' }
  const second = harness(undefined, { savedSession: JSON.stringify(saved) })
  let used
  second.client.login = async (_session, config) => { used = config }
  second.mount()
  await settle()
  assert.equal(used.chat, 'http://test')
  assert.equal(second.store.useOpenIM().session.userID, 'me')
  await second.store.logout()
})

test('a remembered account written with servers (before they were removed) still fills the login page', async () => {
  const h = harness(undefined, { snapshotEntries: [['openim-example-last-account-v1', JSON.stringify({ account: 'old@example.com', config: { chat: 'http://old-server' } })]] })
  h.mount()
  await settle()
  assert.equal(JSON.stringify(h.store.useOpenIM().lastAccount), JSON.stringify({ account: 'old@example.com' }))
})


test('manual logout keeps session and SDK active when encryption preparation fails', async () => {
  const h = harness()
  await h.store.login('alice', 'password')
  const session = h.store.useOpenIM().session
  let calls = 0
  h.client.logout = async () => { calls++ }
  h.client.prepareLogout = async () => { throw new Error('backup offline') }
  await assert.rejects(h.store.logout(), /backup offline/)
  assert.equal(h.store.useOpenIM().session, session)
  assert.equal(calls, 0)
  h.client.prepareLogout = async () => {}
  await h.store.logout()
  assert.equal(calls, 1)
})

test('forced logout bypasses encryption network preparation and still clears the session', async () => {
  const h = harness()
  await h.store.login('alice', 'password')
  h.client.prepareLogout = async () => { throw new Error('must not wait for network') }
  let calls = 0
  h.client.logout = async () => { calls++ }
  await h.store.logout('session.expired')
  assert.equal(h.store.useOpenIM().session, undefined)
  assert.equal(calls, 1)
})

test('a server sign-out keeps the encryption device unless told otherwise; the user\'s own does not', async () => {
  const h = harness()
  const kept = []
  let listened = 0
  h.client.logout = async options => { kept.push(options?.preserveEncryptionDevice) }
  h.store.onSigningOut(async () => { listened++ })
  await h.store.login('me', 'password', { chat: 'http://test' })
  h.events.get('onKickedOffline')()
  await settle()
  assert.equal(h.store.useOpenIM().session, undefined)
  await h.store.login('me', 'password', { chat: 'http://test' })
  await h.store.logout('session.expired', { keepEncryptionDevice: false })
  await h.store.login('me', 'password', { chat: 'http://test' })
  await h.store.logout()
  assert.deepEqual(kept, [true, false, false])
  assert.equal(listened, 2)
})


test('a device-change hint verifies durable authority before signing out and erasing local data', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  let checks = 0
  let erased = 0
  h.client.encryptionDeviceRevoked = async () => { checks++; return true }
  h.client.logout = async () => { erased++ }
  h.events.get('onRecvCustomBusinessMessage')({ key: 'xim.e2ee.devices', data: { userID: 'me' } })
  await settle()
  assert.equal(checks, 1)
  assert.equal(erased, 1)
  assert.equal(h.store.useOpenIM().session, undefined)
})

test('a forged hint or failed authority lookup cannot erase an active device', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  h.client.encryptionDeviceRevoked = async () => { throw new Error('offline') }
  let erased = 0
  h.client.logout = async () => { erased++ }
  h.events.get('onRecvCustomBusinessMessage')({ key: 'xim.e2ee.devices', data: { userID: 'me' } })
  await settle()
  assert.ok(h.store.useOpenIM().session)
  assert.equal(erased, 0)
})

for (const revoked of [true, false])
  test(`a send that finds this device revoked ${revoked ? 'signs out once the server confirms' : 'keeps the session when the server disagrees'}`, async () => {
    const h = harness()
    let signal
    h.client.onEncryptionDeviceRevoked = handler => {
      signal = handler
      return () => { signal = undefined }
    }
    await h.store.login('me', 'password', { chat: 'http://test' })
    let checks = 0
    let erased = 0
    h.client.encryptionDeviceRevoked = async () => { checks++; return revoked }
    h.client.logout = async () => { erased++ }
    signal()
    signal()
    await settle()
    assert.equal(checks, 1)
    assert.equal(erased, revoked ? 1 : 0)
    assert.equal(Boolean(h.store.useOpenIM().session), !revoked)
    if (!revoked)
      await h.store.logout()
    assert.equal(signal, undefined)
  })

test('late device authority from an old login never signs out a replacement account', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  let finish
  h.client.encryptionDeviceRevoked = () => new Promise(resolve => { finish = resolve })
  h.events.get('onRecvCustomBusinessMessage')({ key: 'xim.e2ee.devices', data: { userID: 'me' } })
  await h.store.logout('session.expired')
  await h.store.login('me', 'password', { chat: 'http://test' })
  const replacement = h.store.useOpenIM().session
  finish(true)
  await settle()
  assert.equal(h.store.useOpenIM().session, replacement)
})

test('roster authority hints synchronize only an existing protected chat with the membership barrier', async () => {
  const group = { ...conversation, conversationID: 'sg_team', conversationType: 3, groupID: 'team', userID: '' }
  const ordinary = { ...conversation, conversationID: 'si_me_bob' }
  const h = harness(undefined, { conversations: [group, ordinary] })
  await h.store.login('me', 'password', { chat: 'http://test' })
  const calls = []
  h.client.protectsLocalOutbox = item => item.conversationID === group.conversationID
  h.client.synchronizeProtectedConversation = async (item, changed) => { calls.push([item.conversationID, changed]) }
  const notify = h.events.get('onRecvCustomBusinessMessage')
  notify({ key: 'xim.e2ee.roster', data: { conversationID: group.conversationID, devices: ['untrusted'] } })
  notify({ key: 'xim.e2ee.roster', data: { conversationID: group.conversationID } })
  notify({ key: 'xim.e2ee.roster', data: { conversationID: ordinary.conversationID } })
  notify({ key: 'xim.e2ee.roster', data: { conversationID: 'sg_unknown' } })
  await settle()
  assert.deepEqual(calls, [[group.conversationID, true]])
  assert.ok(h.store.useOpenIM().session)
  await h.store.logout('session.expired')
  notify({ key: 'xim.e2ee.roster', data: { conversationID: group.conversationID } })
  await settle()
  assert.equal(calls.length, 1)
})


test('a roster hint received before the new-conversation callback resumes on catalogue arrival', async () => {
  const group = { ...conversation, conversationID: 'sg_team', conversationType: 3, groupID: 'team', userID: '' }
  const h = harness(undefined, { conversations: [] })
  await h.store.login('me', 'password', { chat: 'http://test' })
  const calls = []
  h.client.protectsLocalOutbox = item => item.conversationID === group.conversationID
  h.client.synchronizeProtectedConversation = async (item, changed) => { calls.push([item.conversationID, changed]) }
  h.events.get('onRecvCustomBusinessMessage')({ key: 'xim.e2ee.roster', data: { conversationID: group.conversationID } })
  await settle()
  assert.deepEqual(calls, [])
  h.events.get('onNewConversation')([group])
  await settle()
  assert.deepEqual(calls, [[group.conversationID, true]])
  h.events.get('onConversationChanged')([{ ...group, unreadCount: 1 }])
  await settle()
  assert.equal(calls.length, 1)
  await h.store.logout()
})

test('a completed catalogue refresh resumes a deferred roster hint even without a new-conversation event', async () => {
  const group = { ...conversation, conversationID: 'sg_team', conversationType: 3, groupID: 'team', userID: '' }
  const h = harness(undefined, { conversations: [] })
  await h.store.login('me', 'password', { chat: 'http://test' })
  const calls = []
  h.client.protectsLocalOutbox = item => item.conversationID === group.conversationID
  h.client.synchronizeProtectedConversation = async (item, changed) => { calls.push([item.conversationID, changed]) }
  h.events.get('onRecvCustomBusinessMessage')({ key: 'xim.e2ee.roster', data: { conversationID: group.conversationID } })
  await settle()
  h.client.conversations = async () => [group]
  h.events.get('onSyncServerFinish')()
  await settle()
  assert.deepEqual(calls, [[group.conversationID, true]])
  await h.store.logout()
})

test('sign-out discards the deferred hint subscription before another login populates the catalogue', async () => {
  const group = { ...conversation, conversationID: 'sg_team', conversationType: 3, groupID: 'team', userID: '' }
  const h = harness(undefined, { conversations: [] })
  await h.store.login('me', 'password', { chat: 'http://test' })
  const calls = []
  h.client.protectsLocalOutbox = item => item.conversationID === group.conversationID
  h.client.synchronizeProtectedConversation = async (item, changed) => { calls.push([item.conversationID, changed]) }
  h.events.get('onRecvCustomBusinessMessage')({ key: 'xim.e2ee.roster', data: { conversationID: group.conversationID } })
  const late = h.events.get('onNewConversation')
  await settle()
  await h.store.logout()
  late([group])
  h.client.conversations = async () => [group]
  await h.store.login('me', 'password', { chat: 'http://test' })
  await settle()
  assert.deepEqual(calls, [])
  await h.store.logout()
})

for (const savedPlatform of [undefined, 5]) {
  test(`macOS replaces legacy Web login without revoking its encryption device (${savedPlatform})`, async () => {
    const retained = [['encryption-catalog', 'retained-device'], ['encrypted-draft', 'retained-draft']]
    const h = harness(undefined, { platformID: 4, savedSession: JSON.stringify({
      session: { userID: 'me', imToken: 'legacy-web', chatToken: 'chat-only' }, platformID: savedPlatform,
    }), snapshotEntries: retained })
    let logins = 0
    let revocations = 0
    let closed = 0
    h.client.login = async () => { logins++ }
    h.client.prepareLogout = async () => { revocations++ }
    h.client.logout = async () => { closed++ }
    h.mount()
    await settle()
    assert.equal(logins, 0)
    assert.equal(revocations, 0)
    assert.equal(closed, 1)
    assert.equal(h.savedSession(), null)
    assert.equal(h.store.useOpenIM().session, undefined)
    assert.equal(h.store.useOpenIM().initialized, true)
    assert.equal(h.store.useOpenIM().error.key, 'session.expired')
    for (const [key, value] of retained) assert.equal(await h.storage.getItem(key), value)
  })
}

test('macOS persists its login platform and restores the matching token normally', async () => {
  const first = harness(undefined, { platformID: 4 })
  await first.store.login('me', 'password')
  assert.equal(JSON.parse(first.savedSession()).platformID, 4)
  const second = harness(undefined, { platformID: 4, savedSession: first.savedSession() })
  let logins = 0
  second.client.login = async () => { logins++ }
  second.mount()
  await settle()
  assert.equal(logins, 1)
  assert.equal(second.store.useOpenIM().session.userID, 'me')
  assert.equal(second.removeCount(), 0)
})

for (const platformID of [1, 2, 5]) {
  test(`legacy platform ${platformID} login remains restorable without platform metadata`, async () => {
    const h = harness(undefined, { platformID, savedSession: JSON.stringify({ session: { userID: 'me', imToken: 'valid', chatToken: 'chat-only' } }) })
    h.mount()
    await settle()
    assert.equal(h.store.useOpenIM().session.userID, 'me')
    assert.equal(h.removeCount(), 0)
  })
}



test('a chat the list does not have yet is looked up on its own', async () => {
  const lookups = []
  const group = { conversationType: 3, conversationID: 'sg_g1', groupID: 'g1', showName: 'Team', unreadCount: 0 }
  const { store } = harness(undefined, { conversations: [], lookup: async (sourceID, sessionType) => {
    lookups.push([sourceID, sessionType])
    return group
  } })
  await store.login('me', 'password', { chat: 'http://test' })
  await settle()
  assert.equal(store.useOpenIM().conversations.length, 0)
  await store.recoverMissingConversation('sg_g1')
  assert.deepEqual(lookups, [['g1', 3]])
  assert.equal(store.useOpenIM().conversations[0].conversationID, 'sg_g1')
  // Already there, or not this account's chat: nothing is asked.
  await store.recoverMissingConversation('sg_g1')
  await store.recoverMissingConversation('si_bob_carol')
  assert.equal(lookups.length, 1)
})

/**
 * A sign-in that defers its IM token (deferIM), the token taken later at /account/im_token. With
 * `approval` the server says the account has encryption: the sign-in is pending until approved.
 */
function deferredLogin (urls, approval = false) {
  return async url => {
    urls.push(url.replace('http://test', ''))
    return url.endsWith('/account/im_token')
      ? { errCode: 0, data: { imToken: 'im-later' } }
      : { errCode: 0, data: { userID: 'me', chatToken: 'chat-only', ...(approval ? { approvalRequired: true } : {}) } }
  }
}
/** The device's own approval of its sign-in, recorded in `urls` as the server would see it. */
const encryptionAt = (enrollment, restore = async () => {}, revoked = false, urls = []) => async () => ({ actions: { restore, approveSignIn: async () => {
  urls.push('/e2ee/session/approve')
  return { deletionCanceled: false }
}, status: async () => {
  if (enrollment instanceof Error) throw enrollment
  return { kind: 'enrollment', enrollment, deviceID: 'xd_this' }
}, forgetIfRevoked: async () => {
  if (!revoked)
    return false
  enrollment = 'restore'
  return true
} } })

test('a new device of an account with encryption elsewhere waits for approval before it takes the IM token', async () => {
  const urls = []
  const h = harness(deferredLogin(urls, true), { encryption: encryptionAt('restore', undefined, false, urls) })
  let sdkLogins = 0
  h.client.login = async () => { sdkLogins++ }
  await h.store.login('me', 'password')
  const waiting = h.store.useOpenIM()
  assert.equal(waiting.deviceApproval.session.userID, 'me')
  assert.equal(waiting.deviceApproval.session.imToken, '')
  assert.equal(waiting.session, undefined)
  assert.equal(waiting.busy, false)
  // Nothing is saved and the other device keeps its token: no IM token was asked for.
  assert.deepEqual(urls, ['/account/login'])
  assert.equal(h.savedSession(), null)
  assert.equal(sdkLogins, 0)
  // Its pairing is current while it waits, though it is not the account in use.
  assert.equal(h.store.captureDeviceApproval(waiting.deviceApproval.session)(), true)
  assert.equal(h.store.captureOpenIMSession('me')(), false)

  await h.store.finishDeviceApproval()
  // Let in, it approves its own sign-in before the server gives it the IM token.
  assert.deepEqual(urls, ['/account/login', '/e2ee/session/approve', '/account/im_token'])
  const signedIn = h.store.useOpenIM()
  assert.equal(signedIn.deviceApproval, undefined)
  assert.equal(signedIn.session.imToken, 'im-later')
  assert.equal(JSON.parse(h.savedSession()).session.imToken, 'im-later')
  assert.equal(sdkLogins, 1)
})

for (const [name, enrollment, approval, expected] of [
  ['already has encryption approves itself and', 'active', true, ['/account/login', '/e2ee/session/approve', '/account/im_token']],
  ['is the account\'s first', 'new', false, ['/account/login', '/account/im_token']],
]) {
  test(`a sign-in that ${name} takes its IM token at once`, async () => {
    const urls = []
    const h = harness(deferredLogin(urls, approval), { encryption: encryptionAt(enrollment, undefined, false, urls) })
    await h.store.login('me', 'password')
    assert.deepEqual(urls, expected)
    assert.equal(h.store.useOpenIM().deviceApproval, undefined)
    assert.equal(h.store.useOpenIM().session.imToken, 'im-later')
  })
}

test('a pending sign-in whose first-device setup stopped half way waits for approval', async () => {
  // The server has the account (approvalRequired) but these keys were never registered ('new'):
  // they cannot approve the sign-in, so it waits for pairing, the recovery code or a reset.
  const urls = []
  const h = harness(deferredLogin(urls, true), { encryption: encryptionAt('new', undefined, false, urls) })
  await h.store.login('me', 'password')
  assert.deepEqual(urls, ['/account/login'])
  assert.equal(h.store.useOpenIM().deviceApproval.session.userID, 'me')
  assert.ok(!h.store.useOpenIM().error)
})

test('a pending sign-in that cannot tell where its keys are does not go on without approval', async () => {
  const urls = []
  const h = harness(deferredLogin(urls, true), { encryption: encryptionAt(new Error('offline'), undefined, false, urls) })
  await h.store.login('me', 'password')
  const state = h.store.useOpenIM()
  assert.deepEqual(urls, ['/account/login'])
  assert.equal(state.session, undefined)
  assert.equal(state.deviceApproval, undefined)
  assert.match(String(state.error?.message ?? state.error), /offline/)
  assert.equal(h.savedSession(), null)
})

test('a pending sign-in on a page where encryption cannot run is refused, saying why', async () => {
  const urls = []
  const h = harness(deferredLogin(urls, true), { encryption: encryptionAt('active', undefined, false, urls), isSecureContext: false })
  await h.store.login('me', 'password')
  assert.deepEqual(urls, ['/account/login'])
  assert.equal(h.store.useOpenIM().session, undefined)
  assert.equal(h.store.useOpenIM().error.key, 'deviceApproval.insecure')
})

test('a device another one removed while it was signed out waits for approval, and its old keys go', async () => {
  const urls = []
  const h = harness(deferredLogin(urls, true), { encryption: encryptionAt('active', async () => {}, true, urls) })
  await h.store.login('me', 'password')
  // The account's other device keeps its IM token: this one has not taken it.
  assert.deepEqual(urls, ['/account/login'])
  assert.equal(h.store.useOpenIM().deviceApproval.session.userID, 'me')
})

test('a sign-in that waited past its IM token grant goes back to the login page, saying so', async () => {
  const urls = []
  const h = harness(async url => {
    urls.push(url.replace('http://test', ''))
    return url.endsWith('/account/im_token')
      ? { errCode: 1002, errMsg: 'no deferred sign-in to finish' }
      : { errCode: 0, data: { userID: 'me', chatToken: 'chat-only', approvalRequired: true } }
  }, { encryption: encryptionAt('restore', undefined, false, urls) })
  await h.store.login('me', 'password')
  await h.store.finishDeviceApproval()
  const state = h.store.useOpenIM()
  assert.deepEqual(urls, ['/account/login', '/e2ee/session/approve', '/account/im_token'])
  assert.equal(state.deviceApproval, undefined)
  assert.equal(state.session, undefined)
  assert.equal(state.busy, false)
  assert.equal(state.error.key, 'deviceApproval.expired')
  assert.equal(h.savedSession(), null)
})

test('going back from approval keeps nothing of that sign-in', async () => {
  const urls = []
  const h = harness(deferredLogin(urls, true), { encryption: encryptionAt('restore', undefined, false, urls) })
  await h.store.login('me', 'password')
  const waiting = h.store.useOpenIM().deviceApproval.session
  h.store.cancelDeviceApproval()
  assert.equal(h.store.useOpenIM().deviceApproval, undefined)
  assert.equal(h.store.captureDeviceApproval(waiting)(), false)
  assert.equal(h.savedSession(), null)
  assert.deepEqual(urls, ['/account/login'])
})

test('the recovery code lets the waiting device in, and is wiped whether or not it was right', async () => {
  const urls = []
  const typed = []
  let wrong = true
  const restore = async code => {
    typed.push({ text: new TextDecoder().decode(code), bytes: code })
    if (wrong)
      throw new Error('wrong code')
  }
  const h = harness(deferredLogin(urls, true), { encryption: encryptionAt('restore', restore, false, urls) })
  await h.store.login('me', 'password')
  await assert.rejects(h.store.restoreDeviceApproval(' WRONG '), /wrong code/)
  assert.equal(h.store.useOpenIM().deviceApproval.session.userID, 'me')
  assert.deepEqual(urls, ['/account/login'])
  wrong = false
  await h.store.restoreDeviceApproval('ABCD-EFGH')
  assert.deepEqual(typed.map(item => item.text), ['WRONG', 'ABCD-EFGH'])
  assert.ok(typed.every(item => item.bytes.every(byte => byte === 0)))
  assert.deepEqual(urls, ['/account/login', '/e2ee/session/approve', '/account/im_token'])
  assert.equal(h.store.useOpenIM().session.imToken, 'im-later')
})

test('a device the account has not let in yet is told why before any way into a call', async () => {
  const urls = []
  let enrollment = 'restore'
  const h = harness(deferredLogin(urls), { encryption: async () => ({ actions: { status: async () => {
    if (enrollment instanceof Error) throw enrollment
    return { kind: 'enrollment', enrollment, deviceID: 'xd_this' }
  } } }) })
  // Signed in without approval (skipped): the device is still waiting to be let in.
  await h.store.login('me', 'password')
  await h.store.finishDeviceApproval()
  const reachedServer = () => urls.some(url => url.endsWith('/user/rtc/call'))
  await assert.rejects(h.store.calls.start('bob', 'Bob', 'imcall-1'), { key: 'call.encryptionRequired' })
  await assert.rejects(h.store.calls.group('g1', 'request-1'), { key: 'call.encryptionRequired' })
  await h.store.calls.join('room-1').catch(() => {})
  assert.equal(reachedServer(), false)
  // Let in, or not known (offline): the call goes to the server as before.
  for (const value of ['active', new Error('offline')]) {
    enrollment = value
    urls.length = 0
    await h.store.calls.start('bob', 'Bob', 'imcall-2').catch(() => {})
    assert.equal(reachedServer(), true)
  }
  // Once let in, it is not asked again for this sign-in.
  enrollment = 'restore'
  urls.length = 0
  await h.store.calls.start('bob', 'Bob', 'imcall-3').catch(() => {})
  assert.equal(reachedServer(), true)
})

test('a chat the SDK no longer lists leaves the list after a whole read, unless it is on screen or changed meanwhile', async () => {
  // The SDK lists only chats with a message: 收藏夹 opened from 我的 and left empty is not one.
  const saved = { ...conversation, conversationID: 'si_me_me', userID: 'me', showName: 'me' }
  const h = harness(undefined, { conversations: [conversation], lookup: async () => saved })
  const ids = () => Array.from(h.store.useOpenIM().conversations, item => item.conversationID)
  await h.store.login('me', 'password', { chat: 'http://test' })
  await h.store.openConversation('me')
  assert.deepEqual(ids(), ['chat-bob', 'si_me_me'])
  const leave = h.store.focusConversation('si_me_me')
  await h.store.refresh()
  assert.deepEqual(ids(), ['chat-bob', 'si_me_me'])
  // Read while it was on screen: leaving it drops it at once, not at the next read.
  leave()
  assert.deepEqual(ids(), ['chat-bob'])
  // Opened again and changed while on screen (a message saved there), leaving it keeps it.
  await h.store.openConversation('me')
  const again = h.store.focusConversation('si_me_me')
  await h.store.refresh()
  h.events.get('onConversationChanged')([{ ...saved, unreadCount: 1 }])
  await settle()
  again()
  assert.deepEqual(ids(), ['chat-bob', 'si_me_me'])
  await h.store.refresh()
  assert.deepEqual(ids(), ['chat-bob'])

  // A chat an event brings while the list is read was not in the pages already read: it stays.
  let release
  h.client.conversations = async () => {
    await new Promise(resolve => { release = resolve })
    return [conversation]
  }
  const reading = h.store.refresh()
  await settle()
  h.events.get('onNewConversation')([{ ...conversation, conversationID: 'si_me_carol', userID: 'carol' }])
  await settle()
  release()
  await reading
  assert.deepEqual(ids(), ['chat-bob', 'si_me_carol'])
  await h.store.logout()
})

test('a chat holding a message waiting to send stays in the list though the SDK does not list it', async () => {
  // Written offline in a chat opened empty: the SDK has no message there, the device has one.
  const dave = { ...conversation, conversationID: 'si_me_dave', userID: 'dave', showName: 'Dave' }
  const waiting = { clientMsgID: 'held-1', sendID: 'me', recvID: 'dave', sendTime: 200, status: 3, contentType: 101, textElem: { content: 'written offline' } }
  const h = harness(undefined, { conversations: [conversation], lookup: async () => dave, held: [{ conversationID: 'si_me_dave', message: waiting }] })
  const ids = () => Array.from(h.store.useOpenIM().conversations, item => item.conversationID)
  await h.store.login('me', 'password', { chat: 'http://test' })
  await h.store.openConversation('dave')
  await h.store.refresh()
  assert.equal(h.store.useOpenIM().heldMessages.si_me_dave.clientMsgID, 'held-1')
  assert.deepEqual(ids(), ['chat-bob', 'si_me_dave'])
  await h.store.logout()
})

test('reading the newest page again keeps where reading back got to, and that it reached the start', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  const at = (n) => ({ ...message, clientMsgID: `m${n}`, seq: n, sendTime: 1000 + n, status: 2, textElem: { content: `m${n}` } })
  const all = Array.from({ length: 9 }, (_, i) => at(i + 1))
  const asked = []
  // Three pages of three, newest first, as the SDK reads them: the cursor is the page's oldest.
  h.client.history = async (_id, cursor) => {
    asked.push(cursor)
    const end = cursor ? Number(cursor.slice(1)) - 1 : 9
    const page = all.slice(Math.max(0, end - 3), end).reverse()
    return { messageList: page, isEnd: end - 3 <= 0, cursor: page.at(-1)?.clientMsgID }
  }
  const state = () => h.store.useOpenIM()
  await h.store.loadHistory('chat-bob')
  await h.store.loadHistory('chat-bob', true)
  await h.store.loadHistory('chat-bob', true)
  assert.equal(state().messages['chat-bob'].length, 9)
  assert.equal(state().historyEnd['chat-bob'], true)
  // Reconnected: the newest page again. It does not bring "Load earlier" back.
  await h.store.loadHistory('chat-bob')
  assert.equal(state().historyEnd['chat-bob'], true)
  // Nor does reading back restart from the newest page's oldest message.
  await h.store.loadHistory('chat-bob', true)
  assert.deepEqual(asked, ['', 'm7', 'm4', '', 'm1'])
  await h.store.logout()
})

test('the newest page read again still sets where reading back starts when the chat holds nothing older', async () => {
  const h = harness()
  await h.store.login('me', 'password', { chat: 'http://test' })
  const at = (n) => ({ ...message, clientMsgID: `m${n}`, seq: n, sendTime: 1000 + n, status: 2, textElem: { content: `m${n}` } })
  let isEnd = true
  h.client.history = async () => ({ messageList: [at(3), at(2)], isEnd, cursor: 'm2' })
  await h.store.loadHistory('chat-bob')
  assert.equal(h.store.useOpenIM().historyEnd['chat-bob'], true)
  // Older messages arrived on the server meanwhile (another device): the page says so, and the chat holds nothing older.
  isEnd = false
  await h.store.loadHistory('chat-bob')
  assert.equal(h.store.useOpenIM().historyEnd['chat-bob'], false)
  await h.store.logout()
})
