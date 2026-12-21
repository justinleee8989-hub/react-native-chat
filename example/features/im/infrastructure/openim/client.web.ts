import type { getSDK, SdkEvent } from '@openim/wasm-client-sdk'
import { platformID } from '../../config'
import type { IMClient } from '../../domain/types'
import type { MessageKey } from '../../i18n'
import { ProductError } from '../../shared/product-error.ts'
import type { E2EETransport } from '../e2ee/api-transport'
import { createProductOwner } from '../e2ee/group-keys/owner'
import { clearPreviewCache } from '../e2ee/web/preview-cache'
import { createWebProductSession } from '../e2ee/web/product-session'
import { installWebDatabaseClose } from './web-database'
import { endWebSession } from './web-session'
import { limitHandshake } from './web-socket-deadline'

type SDK = ReturnType<typeof getSDK>
type Subscription = { event: SdkEvent, listener: (response: { data: unknown }) => void }
interface WebRuntime {
  sdk?: SDK
  loading?: Promise<SDK>
  handlers: Set<Subscription>
  login?: { key: string, promise: Promise<void> }
  authenticatedKey?: string
  // The IM server address of the current login; only its sockets get the handshake deadline.
  ws?: string
  handshakeLimited?: boolean
  generation?: number
  encryption?: ReturnType<typeof encryptionOwner>
  encryptionAPIURL?: string
  // The signed-in account; a session selected for one being added is not its session.
  userID?: string
}
// WASM and its database worker live for the page, not the Metro module lifetime.
const browserRuntime = typeof window === 'undefined' ? undefined : window as Window & { __openIMRuntime?: WebRuntime }
const state: WebRuntime = browserRuntime
  ? (browserRuntime.__openIMRuntime ??= { handlers: new Set() })
  : { handlers: new Set() }

function withTimeout<T>(operation: Promise<T>, milliseconds: number, timeout: MessageKey): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new ProductError(timeout)), milliseconds)
    operation.then(
      value => {
        clearTimeout(timer)
        resolve(value)
      },
      error => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}
function loadScript (src: string, module = false) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    const timer = setTimeout(() => {
      script.remove()
      reject(new ProductError('web.resourceTimeout', { src }))
    }, 20000)
    script.src = src
    if (module)
      script.type = 'module'
    script.onload = () => {
      clearTimeout(timer)
      resolve()
    }
    script.onerror = () => {
      clearTimeout(timer)
      script.remove()
      reject(new ProductError('web.resourceFailed', { src }))
    }
    document.head.appendChild(script)
  })
}
function ready () {
  if (!state.handshakeLimited) {
    // Once per page, before the SDK can dial.
    limitHandshake(window, url => !!state.ws && url.startsWith(state.ws))
    state.handshakeLimited = true
  }
  if (!state.loading)
    state.loading = loadScript('/wasm_exec.js')
      .then(() => loadScript('/openim-sdk-loader.js', true))
      .then(() => {
        // Keep the SDK as native browser modules so its import.meta.url resolves worker.js correctly.
        const browser = window as Window & {
          OpenIMWebSDK?: typeof import('@openim/wasm-client-sdk')
        }
        if (!browser.OpenIMWebSDK)
          throw new ProductError('web.sdkLoadFailed')
        installWebDatabaseClose(browser)
        state.sdk = browser.OpenIMWebSDK.getSDK({
          coreWasmPath: '/openim.wasm',
          sqlWasmPath: '/sql-wasm.wasm',
          debug: false,
        })
        state.handlers.forEach(({ event, listener }) => state.sdk!.on(event, listener))
        return state.sdk
      })
      .catch(error => {
        state.loading = undefined
        throw error
      })
  return state.loading
}
export const client: IMClient = {
  protectsLocalOutbox: conversation => [1, 2, 3].includes(conversation.conversationType),
  createProtectedText: async (text, quote, forward) => protectedSession().messages.text(text, quote, forward),
  createProtectedMedia: async media => protectedSession().messages.media(media),
  createProtectedMention: async (text, members) => protectedSession().messages.mention(text, members),
  sealProtectedEdit: (conversation, target, text) => protectedSession().chat.sealEdit(conversation, target, text),
  openProtectedEdit: (conversationID, source, sealed, at) => protectedSession().chat.openEdit(conversationID, source, sealed, at),
  createProtectedMediaForward: async media => protectedSession().messages.mediaForward(media),
  createProtectedStructuredForward: async message => protectedSession().messages.structuredForward(message),
  stageProtectedMessage: (message, conversation) => protectedSession().chat.stage(message, conversation),
  cancelSend: clientMsgID => inUse()?.chat.cancel(clientMsgID),
  protectedPendingMessages: conversation => protectedSession().chat.pendingMessages(conversation),
  synchronizeProtectedConversation: (conversation, membershipChanged) => protectedSession().chat.synchronize(conversation, membershipChanged),
  async synchronizeProtectedGroups() {
    await inUse()?.actions.synchronizeGroups()
  },
  async encryptionDeviceRevoked() {
    return await inUse()?.actions.deviceRevoked() ?? false
  },
  async login(session, config) {
    const identity = { ...session }
    const server = { ...config }
    const key = JSON.stringify([identity.userID, identity.imToken, identity.chatToken, platformID, server.api, server.ws, server.chat])
    if (state.login) {
      if (state.login.key !== key)
        throw new ProductError('web.otherAccountConnecting')
      return withTimeout(state.login.promise, 30000, 'web.connectTimeout')
    }
    const reusable = state.authenticatedKey === key
    const generation = reusable ? state.generation ?? 0 : (state.generation ?? 0) + 1
    state.generation = generation
    state.userID = identity.userID
    state.authenticatedKey = undefined
    const check = () => {
      if (state.generation !== generation)
        throw new ProductError('session.changedResend')
    }
    // Reserve the attempt before loading resources. Logout must also invalidate
    // a login still waiting for scripts or its protected database owner.
    const promise = Promise.resolve().then(async () => {
      check()
      if (state.encryptionAPIURL !== server.api) {
        await state.encryption?.close()
        check()
        state.encryption = encryptionOwner(server.api)
        state.encryptionAPIURL = server.api
      }
      await getEncryptionSession({ session: identity, baseURL: server.chat, current: () => state.generation === generation })
      check()
      const instance = await ready()
      check()
      const connected = reusable && (await instance.getLoginStatus()).data === 3
      check()
      state.ws = server.ws
      if (!connected)
        await instance.login({
          userID: identity.userID,
          token: identity.imToken,
          platformID,
          apiAddr: server.api,
          wsAddr: server.ws,
          logLevel: 1,
          isLogStandardOutput: false,
        })
      check()
      state.authenticatedKey = key
    })
    const attempt = { key, promise }
    state.login = attempt
    void promise.finally(() => {
      if (state.login === attempt)
        state.login = undefined
    }).catch(() => {})
    await withTimeout(
      promise,
      30000,
      'web.sdkTimeout'
    )
  },
  async prepareLogout() {
    await inUse()?.prepareLogout()
  },
  async logout() {
    state.authenticatedKey = undefined
    state.userID = undefined
    state.generation = (state.generation ?? 0) + 1
    const pending = state.login?.promise
    await state.encryption?.close()
    await clearPreviewCache()
    await pending?.catch(() => {})
    if (state.sdk)
      await endWebSession(
        () => withTimeout(state.sdk!.logout(), 5000, 'web.logoutTimeout'),
        () => window.location.reload()
      )
  },
  on(name, handler) {
    // The Web SDK uses capitalized enum values; native uses lower-case event names.
    const event = `${name[0].toUpperCase()}${name.slice(1)}` as SdkEvent
    // A closing or not-yet-created owner must never expose raw SDK events.
    const listener = (response: { data: unknown }) => {
      inUse()?.events.deliver(name, response.data, handler)
    }
    const subscription = { event, listener }
    state.handlers.add(subscription)
    state.sdk?.on(event, listener)
    return () => {
      state.handlers.delete(subscription)
      state.sdk?.off(event, listener)
    }
  },
  async conversations(offset) {
    const owner = protectedSession()
    const rows = (await (await ready()).getConversationListSplit({ offset, count: 100 })).data
    return owner.events.conversations(rows)
  },
  async conversation(sourceID, sessionType = 1) {
    const owner = protectedSession()
    const row = (await (await ready()).getOneConversation({ sourceID, sessionType })).data
    return owner.events.conversation(row)
  },
  // History is OpenIM's own pages, opened on the fly; nothing protected is kept elsewhere.
  async history(conversationID, startClientMsgID) {
    const owner = protectedSession()
    const page = (await (await ready()).getAdvancedHistoryMessageList({ conversationID, startClientMsgID, count: 30, viewType: 0 })).data
    const messageList = await owner.events.messages(page.messageList ?? [], conversationID)
    if (inUse() !== owner)
      throw new ProductError('session.changedResend')
    const oldest = [...(page.messageList ?? [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.sendTime - b.sendTime)[0]
    return { ...page, messageList, cursor: oldest?.clientMsgID }
  },
  async reopenProtected(messages, conversationID) {
    const owner = protectedSession()
    const opened = await owner.events.messages(messages, conversationID)
    if (inUse() !== owner)
      throw new ProductError('session.changedResend')
    return opened
  },
  createMedia: async media => protectedSession().messages.media(media),
  createLocation: async location => protectedSession().messages.location(location),
  createCard: async card => protectedSession().messages.card(card),
  createText: async text => protectedSession().messages.text(text),
  createQuote: async (text, message) => protectedSession().messages.text(text, message),
  async createForward(message) {
    const drafts = protectedSession().messages
    if (message.encryptedAttachment)
      return drafts.mediaForward(message.encryptedAttachment)
    if ([106, 108, 109].includes(message.contentType))
      return drafts.structuredForward(message)
    return drafts.text(message.quoteElem?.text ?? message.textElem?.content ?? '', undefined, true)
  },
  // Says only which message: an encrypted message's revocation exposes nothing of what it said.
  async revoke(conversationID, clientMsgID) {
    // Within the protected session, as everything else: without one it fails instead of waiting.
    return (await getSDKClient()).revokeMessage({ conversationID, clientMsgID })
  },
  // Server-side search would expose protected content.
  async search() {
    throw new ProductError('e2ee.messageUnsupported')
  },
  send: async (message, conversation) => protectedSession().chat.send(message, conversation),
  async read(conversationID) {
    return (await ready()).markConversationMessageAsRead(conversationID)
  },
  reconnected() {
    void inUse()?.chat.reconnected().catch(() => {})
  },
  async catchUp() {
    // Saying the page is in the foreground makes the SDK pull missed messages (no push on the web).
    await (await ready()).setAppBackgroundStatus(false)
  },
}

export async function getSDKClient () {
  const owner = protectedSession()
  const instance = await ready()
  if (protectedSession() !== owner)
    throw new ProductError('session.changedResend')
  return instance
}

const inUse = () => state.userID ? state.encryption?.current(state.userID) : undefined

function encryptionOwner (apiURL?: string) {
  // Login acquires this owner before SDK login; settings share its lifetime.
  return createProductOwner(auth => createWebProductSession(auth, ready, 'XIM', apiURL))
}

export function getEncryptionSession (auth: E2EETransport) {
  if (!state.encryption)
    state.encryption = encryptionOwner()
  return state.encryption.acquire(auth)
}

export function protectedSession () {
  const owner = inUse()
  if (!owner)
    throw new ProductError('e2ee.deviceSetupRequired')
  return owner
}

export function prepareEncryptedGroupAdmission () {
  const owner = protectedSession()
  // New members get copies of every key version; who they are comes from the server's member list.
  return async (groupID: string) => {
    if (inUse() !== owner)
      throw new ProductError('session.changedResend')
    await owner.chat.admitMembers(groupID)
  }
}

/** @deprecated name kept for Web-only callers. */
export const getWebEncryptionSession = getEncryptionSession
