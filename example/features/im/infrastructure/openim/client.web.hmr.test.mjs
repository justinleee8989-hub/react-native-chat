import { installWebDatabaseClose } from './web-database.ts'
import { createProductOwner } from '../e2ee/group-keys/owner.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { withI18n } from '../../i18n/test-modules.mjs'

const source = new URL('./client.web.ts', import.meta.url)
const settle = () => new Promise(resolve => setImmediate(resolve))

// An owner that projects SDK events unchanged, for tests about the SDK lifecycle itself.
const passThroughSession = () => ({ close: async () => {}, events: { deliver: (_name, data, handler) => handler(data) } })

function harness (overrides = {}) {
  const scripts = []
  const timers = new Map()
  let nextTimer = 0
  const sdkCalls = []
  const loginCalls = []
  const statusCalls = []
  const registered = new Map()
  const limits = []
  const messageCalls = []
  const sdk = {
    createQuoteMessage: async value => { messageCalls.push(['quote', value]); return { data: value } },
    createForwardMessage: async value => { messageCalls.push(['forward', value]); return { data: value } },
    sendMessage: async value => { messageCalls.push(['send', value]); return { data: value.message } },
    on: (event, listener) => {
      const listeners = registered.get(event) || new Set()
      listeners.add(listener)
      registered.set(event, listeners)
    },
    off: (event, listener) => registered.get(event)?.delete(listener),
    login: async options => {
      loginCalls.push(options)
      return overrides.login?.(options, loginCalls.length)
    },
    getLoginStatus: async () => {
      statusCalls.push(true)
      return { data: overrides.getLoginStatus ? await overrides.getLoginStatus(statusCalls.length) : 3 }
    },
  }
  const window = { OpenIMWebSDK: { getSDK: options => { sdkCalls.push(options); return sdk } } }
  const document = {
    createElement: () => ({ remove () {} }),
    head: { appendChild: script => scripts.push(script) },
  }
  const setTimer = (callback, milliseconds) => {
    const id = ++nextTimer
    timers.set(id, { callback, milliseconds })
    return id
  }
  const clearTimer = id => timers.delete(id)
  function loadClient () {
    const module = { exports: {} }
    const outputText = ts.transpileModule(readFileSync(source, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    runInNewContext(outputText, {
      exports: module.exports,
      module,
      window,
      document,
      setTimeout: setTimer,
      clearTimeout: clearTimer,
      require: name => {
        if (/shared\/(product-error|error-message)|i18n\/translate/.test(name)) return withI18n()(name)
        if (name === '../../config') return { platformID: 5 }
        if (name === '../e2ee/group-keys/owner') return { createProductOwner }
        if (name === '../e2ee/web/preview-cache') return { clearPreviewCache: async () => {} }
        if (name === '../e2ee/web/product-session') return { createWebProductSession: (auth, _sdk, _notification, apiURL) => (overrides.createEncryptedSession ?? passThroughSession)(auth, apiURL) }
        if (name === './web-database') return { installWebDatabaseClose }
        if (name === './web-session') return { endWebSession: async () => {} }
        if (name === './web-socket-deadline') return { limitHandshake: (_scope, isServer) => limits.push(isServer) }
        throw new Error(`Unexpected dependency ${name}`)
      },
    })
    return module.exports
  }
  async function finishLoading () {
    // Login opens its protected owner before it requests SDK scripts.
    await settle()
    // Script load callbacks enqueue the next script. Drain each wave until ready settles.
    for (let i = 0; i < 8; i++) {
      await Promise.resolve()
      const pending = scripts.splice(0)
      if (!pending.length) {
        await Promise.resolve()
        if (!scripts.length) return
      }
      for (const script of pending) script.onload?.()
    }
  }
  return {
    loadClient,
    finishLoading,
    expireTimers: milliseconds => {
      for (const [id, timer] of [...timers]) {
        if (timer.milliseconds === milliseconds) {
          timers.delete(id)
          timer.callback()
        }
      }
    },
    sdkCalls,
    messageCalls,
    loginCalls,
    statusCalls,
    registered,
    limits,
  }
}

test('the handshake deadline is installed once per page and covers only the login server', async () => {
  const h = harness()
  const first = h.loadClient()
  const session = { userID: 'me', imToken: 'test-only' }
  const login = first.client.login(session, { api: 'https://api.test', ws: 'wss://ws.test' })
  await h.finishLoading()
  await login
  await h.loadClient().getSDKClient()

  assert.equal(h.limits.length, 1, 'a module reload must not wrap WebSocket again')
  const [isServer] = h.limits
  assert.equal(isServer('wss://ws.test?compression=gzip'), true)
  assert.equal(isServer('wss://media.test/rtc'), false)
})

test('reloading the web client while ready is pending initializes the page SDK once', async () => {
  const h = harness()
  const beforeReload = h.loadClient()
  const session = { userID: 'me', imToken: 'test-only' }
  const config = { api: 'https://api.test', ws: 'wss://ws.test' }
  const oldLogin = beforeReload.client.login(session, config)
  const afterReload = h.loadClient()
  const newLogin = afterReload.client.login(session, config)

  await h.finishLoading()
  await Promise.all([oldLogin, newLogin])

  assert.equal(h.sdkCalls.length, 1, 'module reload must reuse the in-flight page SDK initialization')
  assert.equal(h.loginCalls.length, 1, 'both module instances must share the in-flight SDK login')
})

test('a listener registered before reload survives on the active SDK and can still unsubscribe', async () => {
  const h = harness()
  const previous = h.loadClient()
  let oldListenerCalls = 0
  const unsubscribe = previous.client.on('onConnect', () => { oldListenerCalls++ })
  const current = h.loadClient()
  const ready = current.client.login({ userID: 'me', imToken: 'test-only' }, { api: 'https://api.test', ws: 'wss://ws.test' })
  await h.finishLoading()
  await ready

  const listeners = h.registered.get('OnConnect')
  assert.equal(listeners?.size, 1, 'the active SDK should have exactly one copy of the surviving listener')
  for (const listener of listeners || []) listener({ data: {} })
  assert.equal(oldListenerCalls, 1)
  unsubscribe()
  assert.equal(h.registered.get('OnConnect')?.size, 0, 'the pre-reload unsubscribe must remove its listener')
})

test('reloading after login skips SDK login when the same key is already authenticated', async () => {
  const h = harness()
  const first = h.loadClient()
  const session = { userID: 'me', imToken: 'test-only' }
  const config = { api: 'https://api.test', ws: 'wss://ws.test' }
  const initialLogin = first.client.login(session, config)
  await h.finishLoading()
  await initialLogin

  const reloaded = h.loadClient()
  await reloaded.client.login(session, config)

  assert.equal(h.sdkCalls.length, 1, 'a loaded page SDK must survive module replacement')
  assert.equal(h.statusCalls.length, 1)
  assert.equal(h.loginCalls.length, 1, 'status 3 means the same session needs no second SDK login')
})

test('reloading after the SDK reports logged out performs login again', async () => {
  const h = harness({ getLoginStatus: async () => 0 })
  const first = h.loadClient()
  const session = { userID: 'me', imToken: 'test-only' }
  const config = { api: 'https://api.test', ws: 'wss://ws.test' }
  const initialLogin = first.client.login(session, config)
  await h.finishLoading()
  await initialLogin

  await h.loadClient().client.login(session, config)

  assert.equal(h.statusCalls.length, 1)
  assert.equal(h.loginCalls.length, 2, 'a non-3 login status must cause another SDK login')
})

test('a different token is never treated as the authenticated session', async () => {
  const h = harness()
  const first = h.loadClient()
  const config = { api: 'https://api.test', ws: 'wss://ws.test' }
  const firstLogin = first.client.login({ userID: 'me', imToken: 'old-token' }, config)
  await h.finishLoading()
  await firstLogin

  await h.loadClient().client.login({ userID: 'me', imToken: 'new-token' }, config)

  assert.equal(h.statusCalls.length, 0, 'a different session key must not reuse old login status')
  assert.equal(h.loginCalls.length, 2)
})

test('a different server configuration is not treated as the authenticated session', async () => {
  const h = harness()
  const first = h.loadClient()
  const session = { userID: 'me', imToken: 'test-only' }
  const firstLogin = first.client.login(session, { api: 'https://api-one.test', ws: 'wss://ws-one.test' })
  await h.finishLoading()
  await firstLogin

  await h.loadClient().client.login(session, { api: 'https://api-two.test', ws: 'wss://ws-two.test' })

  assert.equal(h.statusCalls.length, 0, 'a changed server config must not reuse prior authentication')
  assert.equal(h.loginCalls.length, 2)
})

test('a failed SDK login clears the pending attempt so a later module can retry', async () => {
  const h = harness({ login: async (_options, attempt) => {
    if (attempt === 1)
      throw new Error('temporary SDK failure')
  } })
  const first = h.loadClient()
  const session = { userID: 'me', imToken: 'test-only' }
  const config = { api: 'https://api.test', ws: 'wss://ws.test' }
  const failed = first.client.login(session, config)
  await h.finishLoading()
  await assert.rejects(failed, /temporary SDK failure/)

  await h.loadClient().client.login(session, config)

  assert.equal(h.loginCalls.length, 2)
  assert.equal(h.statusCalls.length, 0, 'failed login must not mark the page session authenticated')
})

test('reloading during a timed out SDK login does not start a duplicate underlying login', async () => {
  let finishSDKLogin
  const h = harness({ login: () => new Promise(resolve => { finishSDKLogin = resolve }) })
  const first = h.loadClient()
  const session = { userID: 'me', imToken: 'test-only' }
  const config = { api: 'https://api.test', ws: 'wss://ws.test' }
  const initialLogin = first.client.login(session, config)
  await h.finishLoading()
  await settle()
  assert.equal(h.loginCalls.length, 1)

  const reloaded = h.loadClient()
  const retryLogin = reloaded.client.login(session, config)
  await settle()
  assert.equal(h.loginCalls.length, 1, 'the same pending key must share the in-flight SDK login')

  h.expireTimers(30000)
  const results = await Promise.allSettled([initialLogin, retryLogin])
  assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected'])
  assert.equal(h.loginCalls.length, 1, 'timeout wrappers must not start a second SDK login')
  finishSDKLogin()
})


test('web without an owner blocks SDK and message entry points before loading resources', async () => {
  const h = harness({ createEncryptedSession: () => { throw new Error('Unexpected encrypted session') } })
  const { client, getSDKClient } = h.loadClient()
  const conversation = { conversationID: 'sg_group', conversationType: 3, groupID: 'group' }
  const operations = [
    () => client.createText('private'),
    () => client.createMedia({ type: 'image', uri: 'blob:fixture' }),
    () => client.createCard({}),
    () => client.createLocation({}),
    () => client.createQuote('private', {}),
    () => client.createForward({}),
    () => client.send({}, conversation),
    () => client.createProtectedText('private'),
    () => client.stageProtectedMessage({}, conversation),
  ]
  await assert.rejects(client.login({ userID: 'me', imToken: 'fixture', chatToken: 'chat' }, { api: 'https://api.test', ws: 'wss://ws.test', chat: 'https://chat.test' }), /Unexpected encrypted session/)
  await assert.rejects(getSDKClient(), error => error.key === 'e2ee.deviceSetupRequired')
  for (const operation of operations)
    await assert.rejects(async () => operation(), error => error.key === 'e2ee.deviceSetupRequired')
  await assert.rejects(client.revoke('sg_group', 'message'), error => error.key === 'e2ee.deviceSetupRequired')
  assert.equal(client.protectsLocalOutbox(conversation), true)
  assert.equal(h.sdkCalls.length, 0)
  assert.equal(h.loginCalls.length, 0)
})

test('a warm SDK never delivers raw events after its protected owner closes', async () => {
  const h = harness()
  const first = h.loadClient()
  const received = []
  const unsubscribe = first.client.on('onRecvNewMessages', data => received.push(data))
  const loading = first.client.login({ userID: 'me', imToken: 'test-only' }, { api: 'https://api.test', ws: 'wss://ws.test' })
  await h.finishLoading()
  await loading
  const listeners = h.registered.get('OnRecvNewMessages')
  const raw = [{ clientMsgID: 'synthetic', textElem: { content: 'synthetic legacy message' } }]

  for (const listener of listeners) listener({ data: raw })
  assert.equal(received.length, 1, 'the open owner delivers SDK events')
  await h.loadClient().client.logout()
  for (const listener of listeners) listener({ data: raw })
  assert.equal(received.length, 1, 'surviving listeners must drop events without a protected owner')
  unsubscribe()
  assert.equal(listeners.size, 0)
})


test('protected login creates its owner before SDK login and reuses it after HMR', async () => {
  const owners = []
  let protectedCalls = 0
  const h = harness({
    createEncryptedSession: auth => {
      const owner = {
        auth,
        close: async () => {},
        messages: { text: text => { protectedCalls++; return { encryptedText: true, textElem: { content: text } } } },
        events: { deliver: (_name, _data, handler) => handler({ protectedProjection: true }) },
      }
      owners.push(owner)
      return owner
    },
    login: async () => { assert.equal(owners.length, 1); assert.equal(owners[0].auth.current(), true) },
  })
  const first = h.loadClient()
  const received = []
  first.client.on('onRecvNewMessage', value => received.push(value))
  const session = { userID: 'me', imToken: 'test-only', chatToken: 'chat-only' }
  const config = { api: 'https://api.test', ws: 'wss://ws.test', chat: 'https://chat.test' }
  const initial = first.client.login(session, config)
  await settle()
  await h.finishLoading()
  await initial
  const second = h.loadClient()
  await second.client.login(session, config)
  await second.getSDKClient()
  assert.equal(owners.length, 1, 'HMR must retain the same encrypted database owner')
  assert.equal(h.loginCalls.length, 1)
  assert.equal((await second.client.createText('synthetic')).encryptedText, true)
  assert.equal(protectedCalls, 1)
  assert.deepEqual(h.messageCalls, [], 'protected drafts never reach ordinary SDK message methods')
  for (const listener of h.registered.get('OnRecvNewMessage')) listener({ data: { raw: true } })
  assert.deepEqual(received, [{ protectedProjection: true }])
})

test('logout while SDK resources load prevents a late login', async () => {
  const owners = []
  let closed = 0
  const h = harness({ createEncryptedSession: auth => {
    owners.push(auth)
    return { close: async () => { closed++ } }
  } })
  const { client } = h.loadClient()
  const pending = client.login({ userID: 'me', imToken: 'test-only', chatToken: 'chat-only' },
    { api: 'https://api.test', ws: 'wss://ws.test', chat: 'https://chat.test' })
  const rejected = assert.rejects(pending, error => error.key === 'session.changedResend')
  await settle()
  const leaving = client.logout()
  await h.finishLoading()
  await Promise.all([rejected, leaving])
  assert.equal(h.loginCalls.length, 0)
  assert.equal(closed, 1)
  assert.ok(owners.every(auth => !auth.current()))
})

test('logout also invalidates a scheduled login before its first asynchronous step', async () => {
  const h = harness()
  const { client } = h.loadClient()
  const pending = client.login({ userID: 'me', imToken: 'test-only' }, { api: 'https://api.test', ws: 'wss://ws.test' })
  const rejected = assert.rejects(pending, error => error.key === 'session.changedResend')
  await Promise.all([client.logout(), rejected])
  assert.equal(h.sdkCalls.length, 0)
  assert.equal(h.loginCalls.length, 0)
})


test('login captures account and server before callers can mutate their objects', async () => {
  let ownedAuth
  const h = harness({ createEncryptedSession: auth => {
    ownedAuth = auth
    return { close: async () => {} }
  } })
  const { client } = h.loadClient()
  const session = { userID: 'original', imToken: 'original-im', chatToken: 'original-chat' }
  const config = { api: 'https://original.test/api', ws: 'wss://original.test/ws', chat: 'https://original.test/chat' }
  const pending = client.login(session, config)
  Object.assign(session, { userID: 'replacement', imToken: 'replacement-im', chatToken: 'replacement-chat' })
  Object.assign(config, { api: 'https://replacement.test/api', ws: 'wss://replacement.test/ws', chat: 'https://replacement.test/chat' })
  await settle()
  await h.finishLoading()
  await pending
  assert.equal(ownedAuth.session.userID, 'original')
  assert.equal(ownedAuth.session.chatToken, 'original-chat')
  assert.equal(ownedAuth.baseURL, 'https://original.test/chat')
  assert.equal(ownedAuth.current(), true)
  assert.equal(h.loginCalls[0].userID, 'original')
  assert.equal(h.loginCalls[0].token, 'original-im')
  assert.equal(h.loginCalls[0].apiAddr, 'https://original.test/api')
  assert.equal(h.loginCalls[0].wsAddr, 'wss://original.test/ws')
})


test('protected object access captures the configured API and closes its owner before switching servers', async () => {
  const owners = []
  const h = harness({ createEncryptedSession: (auth, apiURL) => {
    const owner = { auth, apiURL, closed: false, close: async () => { owner.closed = true } }
    owners.push(owner)
    return owner
  } })
  const { client } = h.loadClient()
  const session = { userID: 'me', imToken: 'test-only', chatToken: 'chat-only' }
  const config = { api: 'https://api.first.test', ws: 'wss://ws.test', chat: 'https://chat.test' }
  const initial = client.login(session, config)
  config.api = 'https://api.second.test'
  await settle()
  await h.finishLoading()
  await initial
  assert.equal(owners[0].apiURL, 'https://api.first.test')
  await client.login(session, config)
  assert.equal(owners.length, 2)
  assert.equal(owners[0].closed, true)
  assert.equal(owners[0].auth.current(), false)
  assert.equal(owners[1].apiURL, 'https://api.second.test')
  assert.equal(owners[1].auth.current(), true)
})
