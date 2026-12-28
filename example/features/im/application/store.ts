import { useEffect, useRef, useSyncExternalStore } from 'react'
import { authenticate, requestIMToken } from '../auth/api'
import { onChatTokenRefused } from '../auth/chat-token.ts'
import { normalizeAccount, normalizeEmail } from '../auth/email'
import { isInvalidSDKLoginError } from '../auth/sdk-login-error'
import { callAuthority } from '../calls/authority-api'
import { DEFAULT_MEDIA } from '../calls/default-media'
import { assertJoinableInvitation, parseCallInvitation } from '../calls/invitation.ts'
import { retryRecord } from '../calls/record-retry'
import { createServerCallController } from '../calls/server-controller'
import { encodeSignal } from '../calls/signaling'
import { defaultConfig, platformID } from '../config'
import { conversationSource } from '../domain/conversation-id'
import { accountsFull, readSavedAccounts, type SavedAccount, withAccount, withoutAccount } from '../domain/saved-accounts'
import type { AttachmentPurpose, EncryptedAttachmentDescriptor, GroupMessageReadGuard, ServerConfig, Session } from '../domain/types'
import { isMessageKey, type MessageKey } from '../i18n/translate.ts'
import { withRecoveryCode } from '../infrastructure/e2ee/web/recovery-secret'
import { client, getEncryptionSession } from '../infrastructure/openim/client'
import { setDraftStorageScope } from '../infrastructure/openim/composer-storage'
import { conversationService } from '../infrastructure/openim/conversation-client'
import { attachmentOutbox } from '../infrastructure/storage/attachment-outbox'
import { createHomeSnapshots } from '../infrastructure/storage/home-snapshot'
import { messageOutbox } from '../infrastructure/storage/message-outbox'
import { homeStorage, loginStorage } from '../infrastructure/storage/sealed-storage'
import { storage } from '../infrastructure/storage/storage'
import { createMessageProjectionService } from '../messages/projection'
import { fetchServerHistory, type ServerHistoryRequest } from '../messages/server-history'
import { isProductError, ProductError, ServerError } from '../shared/product-error.ts'
import { forgetRemembered } from '../shared/remembered'
import { offlineStatus, provideConnectionStatus } from './connection-status'
import { createConversationActions } from './conversation-actions'
import { deviceID } from './device-id'
import { subscribeEvents } from './events'
import { createConversationRecovery } from './foreground-recovery'
import { watchHomeSnapshot } from './home-persistence'
import { createMessaging } from './messaging'
import { createRuntime, sameFields } from './runtime'

declare const module: { hot?: { data?: { snapshot?: ReturnType<ReturnType<typeof createRuntime>['snapshot']> }, dispose: (callback: () => void) => void } }

// The saved logins (`key`, `accountsKey`) hold the chat and IM tokens: they are kept in
// `loginStorage`, sealed under a keychain key (docs/openim/FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-4).
const key = 'openim-example-session-v1'
/**
 * Why this tab was signed out, kept until the login page shows it. On the web, signing out reloads
 * the page, and the message set in memory before the reload was gone by the time the page loaded.
 */
const signOutReasonKey = 'openim-example-signout-reason-v1'
/**
 * The account (email) last signed in with, kept through any sign-out so the login page is filled in
 * and only the password is asked. The saved login holds the user ID and tokens only.
 */
const lastAccountKey = 'openim-example-last-account-v1'
/** 多账号: every account signed in on this device (`SavedAccount`), the current one among them. */
const accountsKey = 'openim-example-accounts-v1'
const homeSnapshots = createHomeSnapshots(homeStorage)
// The saved account could not reach the IM server for a reason other than its credentials. The user
// stays in the app on the cached list and is told only that; the store connects again by itself,
// waiting 2s, then twice as long each time up to 30s. A pull, the chat list's periodic sync or
// 重新加载 tries at once.
let offline: { session: Session, config: ServerConfig } | undefined
let reconnectTimer: ReturnType<typeof setTimeout> | undefined
let reconnectDelay = 0
let reconnecting: Promise<void> | undefined
function stopReconnecting () {
  offline = undefined
  clearTimeout(reconnectTimer)
  reconnectTimer = undefined
  reconnectDelay = 0
}
function scheduleReconnect () {
  clearTimeout(reconnectTimer)
  reconnectDelay = Math.min(reconnectDelay ? reconnectDelay * 2 : 2000, 30000)
  reconnectTimer = setTimeout(() => {
    void reconnect()
  }, reconnectDelay)
}
/**
 * Away this long, the connection the SDK still calls open is likely dead (the system suspends the app,
 * the network changes meanwhile), and the SDK would find out only when its next read times out, up to
 * 30s later. It is closed and opened again instead.
 */
const STALE_AFTER_AWAY = 10000
/**
 * The app came back to the front after `away` ms. A connection likely dead is opened again at once
 * (the SDK closes only an open one: one still being made, or waiting to retry, is left to it), and
 * the app's own offline retries go now instead of after up to 30s.
 */
export function resumeConnection (away = 0) {
  if (!runtime.state.session)
    return
  if (away >= STALE_AFTER_AWAY && runtime.link === 'connected')
    void client.networkChanged?.().catch(() => {})
  if (offline && !reconnecting) {
    clearTimeout(reconnectTimer)
    reconnectDelay = 0
    void reconnect()
  }
}
function reconnect () {
  const target = offline
  if (!target)
    return Promise.resolve()
  if (!reconnecting)
    reconnecting = connect(target.session, target.config, true).finally(() => {
      reconnecting = undefined
    })
  return reconnecting
}
/**
 * The SDK signs in over the network, and with a network that answers nothing (Wi-Fi without internet,
 * a weak signal) it can wait a minute or more. Past `SDK_LOGIN_SLOW` the app opens on what it has
 * while the login goes on, and carries on the moment it finishes: no retry to wait for. Only past
 * `SDK_LOGIN_GIVE_UP` is it given up for the offline retries (`scheduleReconnect`).
 */
const SDK_LOGIN_SLOW = 5000
const SDK_LOGIN_GIVE_UP = 60000
/** The generation whose SDK login is still running: a refresh then has nothing to read (`refresh`). */
let loginPending = -1
function loginWithin (login: Promise<void>) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ProductError('status.offline')), SDK_LOGIN_GIVE_UP)
    login.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
let stopHomeSnapshot = () => {}
let flushHomeSnapshot = async () => {}
const runtime = createRuntime(defaultConfig)
provideConnectionStatus({ subscribe: runtime.subscribe, status: () => runtime.snapshot().status })
/**
 * Still connecting after this long, the server is as good as unreachable (a network that answers
 * nothing, which the SDK may never call a failure): it is said the same as one that refuses, at once
 * on every page, until a connection succeeds (`onConnecting` keeps it, `onConnectSuccess` ends it).
 */
const UNREACHABLE_AFTER = 10000
function watchUnreachable () {
  let watched = runtime.state.status
  let timer: ReturnType<typeof setTimeout> | undefined
  runtime.subscribe(() => {
    const { status } = runtime.state
    if (status === watched)
      return
    watched = status
    clearTimeout(timer)
    timer = undefined
    if (status === 'connecting')
      timer = setTimeout(() => {
        if (runtime.state.status === 'connecting')
          runtime.update({ status: offlineStatus, syncError: '' })
      }, UNREACHABLE_AFTER)
  })
}
watchUnreachable()
if (typeof module !== 'undefined' && module.hot?.data?.snapshot) {
  runtime.update({ ...module.hot.data.snapshot, busy: false })
  const { offline: wasOffline, session, config } = module.hot.data.snapshot
  if (wasOffline && session) {
    offline = { session, config }
    scheduleReconnect()
  }
}
const messaging = createMessaging(runtime, client, async message => {
  const invite = parseCallInvitation(message.textElem?.content || '')
  if (!invite)
    return
  const { session, config } = runtime.state
  if (!session)
    throw new ProductError('session.signInFirst')
  const calls = await callAuthority(session, config.chat, { action: 'inspect', room: invite.room })
  assertJoinableInvitation(calls[0])
}, {
  async load (conversationID, messageIDs) {
    const { session, config } = runtime.state
    if (!session)
      throw new ProductError('session.signInFirst')
    const epoch = runtime.generation
    const records = await createMessageProjectionService(session, config.chat).load(conversationID, messageIDs)
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedReloadMessages')
    return records
  },
}, attachmentOutbox, recheckAttachmentDelivery, messageOutbox)
export const { setPinned, setMuted, setArchived, clearConversation, removeConversations } = createConversationActions(runtime, conversationService, () => flushHomeSnapshot())
let disposeEvents = () => {}
let restored = false
// Starting, joining and answering: the ways into a call, from any screen.
const callEntries = new Set(['create', 'join', 'accept'])
const callsAllowed = new Set<string>()
/**
 * A call's keys and its record in the chat are encrypted, so a device the account has not let in
 * yet could only ring into a failure; it is told why before the call page opens. Not knowing (no
 * answer, a browser where encryption cannot run) tries the call as before.
 */
async function assertCallsEncrypted (session: Session, chatURL: string) {
  const key = JSON.stringify([chatURL, session.userID])
  // A device let in stays in for the sign-in (removing it signs it out), so it is asked once. While
  // another account is being added the key session is that account's; taking it back would end its
  // pairing, so the call is tried as before.
  if (callsAllowed.has(key) || runtime.state.deviceApproval)
    return
  const status = await getEncryptionSession({ session, baseURL: chatURL, current: captureOpenIMSession(session.userID) })
    .then(owner => owner.actions.status())
    .catch(() => undefined)
  if (status?.enrollment === 'restore')
    throw new ProductError('call.encryptionRequired')
  if (status?.enrollment === 'active')
    callsAllowed.add(key)
}
export const calls = createServerCallController({ media: DEFAULT_MEDIA, request: async request => {
  const epoch = runtime.generation
  const { session, config } = runtime.state
  if (!session)
    throw new ProductError('session.signInFirst')
  if (callEntries.has(request.action))
    await assertCallsEncrypted(session, config.chat)
  const result = await callAuthority(session, config.chat, request)
  if (epoch !== runtime.generation)
    throw new ProductError('session.changed')
  return result
}, record: async (peer, signal) => {
  const epoch = runtime.generation
  if (!runtime.state.session)
    throw new ProductError('session.signInFirst')
  const conversation = await client.conversation(peer, 1)
  const text = encodeSignal(signal)
  const message = client.protectsLocalOutbox?.(conversation) && client.createProtectedText
    ? await client.createProtectedText(text)
    : await client.createText(text)
  if (epoch !== runtime.generation)
    throw new ProductError('session.changed')
  const delivered = await retryRecord(() => client.send(message, conversation), () => epoch === runtime.generation)
  if (epoch !== runtime.generation)
    return
  runtime.mergeConversations([conversation])
  runtime.addMessages(conversation.conversationID, [delivered])
  void messaging.refresh().catch(error => {
    if (epoch === runtime.generation)
      runtime.reportSyncError(error)
  })
} })
export const { reportError, reportSendError, reportSyncError } = runtime
/** Leaving a chat: what failed there (`error`) belongs to it, and is not carried onto the chat list. */
export function dismissError () {
  if (runtime.state.error)
    runtime.update({ error: '' })
}
export const {
  openConversation,
  loadHistory,
  reportEarlierHistoryError,
  focusConversation,
  sendText,
  sendLocation,
  sendCard,
  sendTextChecked,
  sendPreparedChecked,
  sendMedia,
  sendAttachmentBatchChecked,
  retryMessage,
  cancelUpload,
  sendQuote,
  forwardMessage,
  revokeMessage,
  sealEncryptedEdit,
  openEncryptedEdit,
  applyEncryptedEdit,
  searchMessages,
  ensureMessageLoaded,
} = messaging
export const {
  createAttachmentBatch,
  getAttachmentBatch,
  listAttachmentBatches,
  runAttachmentBatch,
} = messaging

/** `quiet`: a reconnect while the user is already in the app, which keeps the offline status up. */
async function connect (session: Session, config: ServerConfig, quiet = false) {
  const epoch = ++runtime.generation
  stopHomeSnapshot()
  setDraftStorageScope(JSON.stringify([config.api, config.ws]))
  disposeEvents()
  runtime.link = 'unknown'
  runtime.update(quiet ? { config } : { busy: true, error: '', syncError: '', status: 'connecting', config })
  disposeEvents = subscribeEvents(client, runtime, { ...messaging, refresh }, {
    epoch,
    logout,
    receiveCall: message => calls.receive(message),
    connected: () => calls.recheck(),
    callChanged: notice => calls.notified(notice),
  })
  let sdkLoggedIn = false
  const slow = setTimeout(() => {
    if (epoch === runtime.generation)
      runtime.update({ session, offline: true, initialized: true, busy: false })
  }, SDK_LOGIN_SLOW)
  loginPending = epoch
  try {
    try {
      await loginWithin(client.login(session, config))
    } finally {
      clearTimeout(slow)
      if (loginPending === epoch)
        loginPending = -1
    }
    if (epoch !== runtime.generation)
      return
    sdkLoggedIn = true
    stopReconnecting()
    calls.reset(session.userID)
    runtime.update({ session, offline: false, status: 'fetching', initialized: true, startupSnapshot: undefined })
    stopHomeSnapshot()
    const homePersistence = watchHomeSnapshot(runtime, homeSnapshots, session.userID, config)
    stopHomeSnapshot = homePersistence.stop
    flushHomeSnapshot = homePersistence.flush
    await restoreAttachments()
    if (epoch !== runtime.generation)
      return
    await refresh()
  } catch (error) {
    if (epoch !== runtime.generation)
      return
    if (!sdkLoggedIn && isInvalidSDKLoginError(error)) {
      await homeSnapshots.remove(session.userID, config)
      await logout('session.expired')
      return
    }
    if (sdkLoggedIn) {
      runtime.update({ busy: false, status: 'syncFailed' })
      runtime.reportSyncError(new ProductError('sync.signedInButFailed'))
      return
    }
    const recoveryEpoch = ++runtime.generation
    disposeEvents()
    calls.reset('')
    stopHomeSnapshot()
    runtime.activeID = ''
    runtime.pendingMessages = []
    messaging.reset()
    if (recoveryEpoch === runtime.generation) {
      // Not a credentials problem: open the app on what it has instead of the login page.
      offline = { session, config }
      runtime.update({ session, offline: true, initialized: true, busy: false, status: offlineStatus, error: '', syncError: '' })
      scheduleReconnect()
    }
    return
  }
  if (epoch === runtime.generation)
    runtime.update({ busy: false })
}
export async function refresh () {
  // The SDK is still signing in: what it would read is what the app already shows, and the login
  // finishing refreshes by itself. Read now, it could wait as long as the login.
  if (loginPending === runtime.generation)
    return undefined
  if (offline) {
    await reconnect()
    return undefined
  }
  const epoch = runtime.generation
  const session = runtime.state.session
  const initial = !runtime.state.conversationsLoaded && !runtime.state.conversations.length
  if (initial && session)
    runtime.update({ busy: true, error: '' })
  try {
    await messaging.refresh()
    if (epoch !== runtime.generation || session !== runtime.state.session)
      return
    // The SDK answers from its local database while the server is unreachable: a refresh that worked
    // says nothing about the connection, so it says what the SDK last said of it (`runtime.link`):
    // 已连接 over 连接中 hid a server that never answered, with no notice at all.
    if (session) {
      const { link } = runtime
      const status = runtime.state.status === offlineStatus || link === 'failed'
        ? offlineStatus
        : link === 'connecting' ? 'connecting' : 'connected'
      runtime.update({ status, error: '', syncError: '' })
    }
  } catch (error) {
    if (epoch !== runtime.generation || session !== runtime.state.session)
      return
    if (session) {
      runtime.update({ status: 'syncFailed' })
      runtime.reportSyncError(new ProductError('sync.chatsFailed'))
    }
    throw error
  } finally {
    if (initial && epoch === runtime.generation && session === runtime.state.session)
      runtime.update({ busy: false })
  }
}
const recoverConversation = createConversationRecovery({
  isCurrent: context => runtime.generation === context.generation && runtime.activeID === context.conversationID && runtime.state.session === context.session,
  refresh,
  loadHistory: async (conversationID: string) => {
    await messaging.loadHistory(conversationID)
    // A read that fails (offline) is the sync's to say, as when a message comes in (events.ts),
    // not a failure of the chat coming back: its history is shown.
    const epoch = runtime.generation
    await messaging.readActive(conversationID).catch(error => {
      if (epoch === runtime.generation)
        runtime.reportSyncError(error)
    })
  },
})
export function resumeConversation (conversationID: string, session: Session) {
  return recoverConversation({ conversationID, generation: runtime.generation, session })
}
/**
 * A chat opened before the chat list has it (a link, or a page reloaded while the first sync was
 * still being saved): asks the SDK for that one conversation instead of waiting for a list refresh
 * that may never bring it. The chat page calls it when it opens and after each change of the
 * connection; a chat this account has no part in has nothing to look up.
 */
export async function recoverMissingConversation (conversationID: string) {
  const session = runtime.state.session
  const source = session ? conversationSource(conversationID, session.userID) : undefined
  if (!source || runtime.state.conversations.some(item => item.conversationID === conversationID))
    return
  await messaging.openConversation(source.sourceID, source.sessionType)
}
/** Signs in to the servers the app was built for (`defaultConfig`); there is no choosing one. */
export async function login (typed: string, password: string, twoStep: { password?: string, resetCode?: string } = {}) {
  if (runtime.state.busy)
    return
  // As the server keeps it, so the accounts kept here are found by it too, however it was typed.
  const account = normalizeAccount(typed)
  const config = defaultConfig
  // Adding an account (多账号) keeps the one in use, and its chats, until the new one signs in.
  const adding = !!runtime.state.session
  if (!adding)
    stopReconnecting()
  // The account in use keeps its generation while another signs in: its events are dropped once
  // the generation moves on, so only leave() moves it, after the new account is in.
  let epoch = adding ? runtime.generation : ++runtime.generation
  // This sign-in took the key session to ask whether it needs approval (多账号 gives it back).
  let checked = false
  runtime.update({ busy: true, error: '', syncError: '', mentioned: undefined, ...(adding ? {} : { startupSnapshot: undefined, savedReadInfo: undefined, conversations: [], conversationsLoaded: false }) })
  try {
    // Checked before signing in as well: signing in calls off a pending deletion and trusts this
    // device for two-step verification, which a refused account should not get.
    const saved = runtime.state.accounts || []
    if (accountsFull(saved, saved.find(item => item.account === account)?.session.userID || ''))
      throw new ProductError('accounts.full')
    const { deletionCanceled, approvalRequired, ...session } = await authenticate(account, password, config.chat, platformID, fetch, {
      deviceID: await deviceID(),
      twoStepPassword: twoStep.password,
      twoStepResetCode: twoStep.resetCode,
      deferIM: true,
    })
    if (epoch === runtime.generation) {
      if (accountsFull(runtime.state.accounts || [], session.userID))
        throw new ProductError('accounts.full')
      const signedIn: DeviceApproval = {
        session,
        account,
        ...(deletionCanceled ? { deletionCanceled } : {}),
        ...(approvalRequired ? { approvalRequired } : {}),
      }
      checked = !session.imToken
      if (session.imToken || !await needsDeviceApproval(signedIn, epoch))
        epoch = await signIn(signedIn, epoch)
      else if (epoch === runtime.generation)
        runtime.update({ deviceApproval: signedIn })
    }
  } catch (error) {
    if (checked && !runtime.state.deviceApproval)
      reclaimEncryption()
    if (epoch === runtime.generation)
      reportError(error)
  }
  if (epoch === runtime.generation)
    runtime.update({ busy: false })
}
type DeviceApproval = NonNullable<ReturnType<typeof runtime.snapshot>['deviceApproval']>
/**
 * The key session of a sign-in that is not the account in use yet. It stays current while that
 * login does (its generation), which covers the wait for approval: what is done in it (pairing,
 * the recovery code) reuses the same session, and taking the IM token moves on to a new one.
 */
function pendingEncryption (session: Session, epoch: number) {
  return getEncryptionSession({ session, baseURL: defaultConfig.chat, current: () => epoch === runtime.generation })
}
/** Whether this sign-in is still the one waiting for approval, for its pairing screen. */
export function captureDeviceApproval (session: Session): () => boolean {
  return () => runtime.state.deviceApproval?.session === session
}
/**
 * Whether a new sign-in has to wait on the approval page. The server says when the account has
 * encryption (`approvalRequired`): then the sign-in reaches nothing, IM token included, until a
 * device of the account approves it. A device that still holds its keys approves itself at once
 * (signIn); any other waits for another device, the recovery code or a reset. That includes keys of
 * a first-device setup that stopped half way ('new'): the server already has the account, the keys
 * were never registered, and they cannot approve anything. There is no going on without: not
 * knowing, or a page where encryption cannot run, is an error (2026-12-26).
 */
async function needsDeviceApproval ({ session, approvalRequired }: DeviceApproval, epoch: number) {
  if (!approvalRequired)
    return false
  if (globalThis.isSecureContext === false)
    throw new ProductError('deviceApproval.insecure')
  const owner = await pendingEncryption(session, epoch)
  const { enrollment } = await owner.actions.status()
  // Keys left here from before are checked first: another device may have removed this one.
  return enrollment !== 'active' || await owner.actions.forgetIfRevoked()
}
/**
 * Takes the IM token if the sign-in has none yet, then makes the account the one in use: saved,
 * and connected. An account in use before it (多账号) is left first. Returns the generation.
 */
async function signIn ({ session: signedIn, account, deletionCanceled, approvalRequired }: DeviceApproval, epoch: number) {
  const config = defaultConfig
  // A pending sign-in is let in by this device's own keys first; until then the server refuses
  // the IM token and everything else.
  if (approvalRequired && !signedIn.imToken) {
    const approved = await (await pendingEncryption(signedIn, epoch)).actions.approveSignIn()
    deletionCanceled ||= approved.deletionCanceled
    if (epoch !== runtime.generation)
      return epoch
  }
  // The server keeps a deferred sign-in's grant for its IM token 30 minutes: past that it says no
  // permission (1002), and every 继续登录 after said so again (2026-12-16).
  const session = signedIn.imToken ? signedIn : await requestIMToken(signedIn, config.chat, platformID).catch(error => {
    throw error instanceof ServerError && error.errCode === 1002 ? new ProductError('deviceApproval.expired') : error
  })
  if (epoch !== runtime.generation)
    return epoch
  runtime.update({ deviceApproval: undefined })
  if (runtime.state.session) {
    epoch = await leave({ busy: true })
    if (epoch !== runtime.generation)
      return epoch
  }
  if (deletionCanceled)
    runtime.update({ deletionCanceled: true })
  await saveAccounts(withAccount(runtime.state.accounts || [], { session, account }))
  runtime.update({ lastAccount: { account } })
  await storage.setItem(lastAccountKey, JSON.stringify({ account })).catch(() => {})
  await loginStorage.setItem(key, JSON.stringify({ session, config, platformID }))
  await storage.removeItem(signOutReasonKey)
  if (epoch !== runtime.generation)
    return epoch
  await connect(session, config)
  return epoch
}
/**
 * The device waiting at sign-in is let into encryption, or the user goes on without it: it takes
 * its IM token now, and the account's other device on this platform is signed out.
 */
export async function finishDeviceApproval () {
  const pending = runtime.state.deviceApproval
  if (!pending || runtime.state.busy)
    return
  let epoch = runtime.generation
  runtime.update({ busy: true, error: '' })
  try {
    epoch = await signIn(pending, epoch)
  } catch (error) {
    // The sign-in lapsed: back to the login page to sign in again. This device's keys stay, so it
    // goes straight in then.
    if (epoch === runtime.generation && isProductError(error) && error.key === 'deviceApproval.expired') {
      runtime.update({ deviceApproval: undefined, busy: false, error })
      reclaimEncryption()
      return
    }
    if (epoch === runtime.generation)
      reportError(error)
  }
  if (epoch === runtime.generation)
    runtime.update({ busy: false })
}
/**
 * The device waiting at sign-in is let in with the recovery code, then goes on as above. A wrong
 * code throws and it keeps waiting; the code's bytes are wiped either way.
 */
export async function restoreDeviceApproval (code: string) {
  const pending = runtime.state.deviceApproval
  if (!pending)
    return
  const owner = await pendingEncryption(pending.session, runtime.generation)
  await withRecoveryCode(code, bytes => owner.actions.restore(bytes))
  if (runtime.state.deviceApproval === pending)
    await finishDeviceApproval()
}
/**
 * The recovery code and every other device are lost: the account's keys are reset after a code
 * sent to its email, which lets this device in, then it goes on as above.
 */
export async function resetDeviceApproval (email: string, code: string) {
  const pending = runtime.state.deviceApproval
  if (!pending)
    return
  const owner = await pendingEncryption(pending.session, runtime.generation)
  await owner.actions.reset({ email: normalizeEmail(email), code })
  if (runtime.state.deviceApproval === pending)
    await finishDeviceApproval()
}
// Called as the sign-in waiting for approval is given up, while it is still current: its pairing
// request is withdrawn first, so the account's other devices stop showing it. Withdrawn as the
// page closed, after, its requests were refused as from an account no longer signed in, and the
// other devices kept the dead request, which kept a newer sign-in's request away (2026-12-29).
const approvalEnding = new Set<() => void>()
/** `leave` runs as the sign-in waiting for approval is given up, before it stops being current. */
export function onDeviceApprovalCancel (leave: () => void) {
  approvalEnding.add(leave)
  return () => {
    approvalEnding.delete(leave)
  }
}
/** Back from the sign-in waiting for approval: nothing of it was saved, and the other device stays signed in. */
export function cancelDeviceApproval () {
  if (!runtime.state.deviceApproval || runtime.state.busy)
    return
  approvalEnding.forEach(leave => leave())
  runtime.update({ deviceApproval: undefined, error: '' })
  reclaimEncryption()
}
/**
 * One account's key session at a time: a sign-in that did not go through took it from the account
 * in use (多账号). What that account received meanwhile could not be opened, so its chats are read
 * again once the session is back.
 */
function reclaimEncryption () {
  const { session, config } = runtime.state
  if (session)
    void getEncryptionSession({ session, baseURL: config.chat, current: captureOpenIMSession(session.userID) })
      .then(() => refresh())
      .catch(() => {})
}
function loadLastAccount (raw: string | null) {
  if (!raw || runtime.state.lastAccount)
    return
  try {
    // Entries written before the server settings were removed also hold `config`; it is ignored.
    const value = JSON.parse(raw) as { account?: unknown }
    if (typeof value.account === 'string')
      runtime.update({ lastAccount: { account: value.account } })
  } catch {
    /* A damaged entry only means the login page starts empty. */
  }
}
async function restore (retry = false) {
  if ((!retry && restored) || runtime.state.busy)
    return
  if (!retry)
    restored = true
  const epoch = runtime.generation
  runtime.update({ busy: true, error: '', keyringFailed: false })
  // Not awaited: only the login page uses it, and it fills in whenever this arrives.
  void storage.getItem(lastAccountKey).then(loadLastAccount, () => {})
  try {
    // Read twice before giving up: a failed read is rarely the data, and there is no choice to offer.
    const saved = await loginStorage.getItem(key).catch(() => loginStorage.getItem(key))
    if (epoch !== runtime.generation)
      return
    if (saved) {
      // The built-in servers, not the ones saved with the login: a login saved while the login page
      // could still choose servers may name one this build no longer reaches, and there is no longer
      // a way to change it. A token from another server is refused here like any dead token, which
      // signs out to the login page with the account filled in.
      const { session, platformID: savedPlatform } = JSON.parse(saved)
      // Older desktop logins carry Web tokens. Reauthenticate before opening an
      // encryption owner; forced sign-out retains the encryption device and DB.
      if ((savedPlatform !== undefined && savedPlatform !== platformID) || (platformID === 4 && savedPlatform === undefined)) {
        await logout('session.expired')
        return
      }
      const config = defaultConfig
      const accounts = readSavedAccounts(await loginStorage.getItem(accountsKey).catch(() => null))
      runtime.update({ accounts: accounts.some(item => item.session.userID === session.userID)
        ? accounts
        : withAccount(accounts, { session, account: runtime.state.lastAccount?.account || '' }) })
      const startupSnapshot = await homeSnapshots.load(session.userID, config)
      if (epoch !== runtime.generation)
        return
      runtime.update({ config, startupSnapshot,
        conversations: startupSnapshot?.conversations || [], conversationsLoaded: !!startupSnapshot, savedReadInfo: startupSnapshot?.readInfo })
      await connect(session, config)
      return
    }
    runtime.update({ accounts: readSavedAccounts(await loginStorage.getItem(accountsKey).catch(() => null)) })
    // A lost reason must not turn into "could not read the saved login".
    const reason = await storage.getItem(signOutReasonKey).catch(() => null)
    if (reason)
      await storage.removeItem(signOutReasonKey).catch(() => {})
    if (epoch !== runtime.generation)
      return
    // The reason is saved as its text's key; anything else (an older build's wording) is dropped.
    runtime.update({ busy: false, ...(reason && isMessageKey(reason) ? { error: new ProductError(reason) } : {}) })
  } catch (error) {
    // The saved login is fine; the system keyring did not give the key (a Keychain prompt declined or
    // stuck). Signing in again would need the same key, so the start page offers to try again.
    if (epoch === runtime.generation)
      runtime.update(isProductError(error) && error.key === 'e2ee.keyringUnavailable'
        ? { busy: false, keyringFailed: true }
        : { busy: false, error: new ProductError('session.savedUnreadable') })
  } finally {
    runtime.update({ initialized: true })
  }
}
/**
 * Reads back the attachments and messages waiting to send; a failure is kept (`attachmentsUnrestored`)
 * until one works.
 */
async function restoreAttachments () {
  const epoch = runtime.generation
  try {
    await Promise.all([messaging.restoreAttachmentBatches(), messaging.restoreHeldMessages()])
    if (epoch === runtime.generation)
      runtime.update({ attachmentsUnrestored: false })
  } catch {
    if (epoch === runtime.generation)
      runtime.update({ attachmentsUnrestored: true })
  }
}
export function retryAttachmentRestore () {
  return restoreAttachments()
}
export async function retryRestore () {
  if (runtime.state.busy)
    return
  if (offline) {
    await reconnect()
    return
  }
  if (runtime.state.session) {
    const epoch = runtime.generation
    runtime.update({ busy: true, error: '' })
    try {
      await restoreAttachments()
      await refresh()
    } catch (error) {
      if (epoch === runtime.generation)
        runtime.update({ error: error || new ProductError('session.restoreFailed') })
      /* refresh preserves a retryable status and the current SDK session. */
    } finally {
      if (epoch === runtime.generation)
        runtime.update({ busy: false })
    }
    return
  }
  await restore(true)
}
/**
 * Stops everything the account in use runs and signs the SDK out; its saved login and home snapshot
 * stay, for switching back. Returns the new generation. `keepEncryptionDevice`: false only when the
 * account is signed out for good by its user.
 */
async function leave (patch: Parameters<typeof runtime.update>[0] = {}, { keepEncryptionDevice = true } = {}) {
  await flushHomeSnapshot().catch(() => {})
  stopReconnecting()
  stopHomeSnapshot()
  void calls.finish().catch(() => {})
  calls.reset('')
  callsAllowed.clear()
  const epoch = ++runtime.generation
  disposeEvents()
  // Queue native teardown before publishing signedOut: a login triggered by
  // subscribers must wait behind this account's teardown and SDK shutdown.
  const cleanup = client.logout({ preserveEncryptionDevice: keepEncryptionDevice }).catch(() => {})
  runtime.activeID = ''
  runtime.pendingMessages = []
  messaging.reset()
  runtime.update({
    session: undefined,
    offline: false,
    startupSnapshot: undefined,
    savedReadInfo: undefined,
    busy: true,
    syncError: '',
    attachmentsUnrestored: false,
    conversationsLoaded: false,
    conversations: [],
    messages: {},
    historyEnd: {},
    historyLoading: {},
    historyPaging: {},
    deviceApproval: undefined,
    // Group chats share their ID across accounts: the next account must not show this one's @.
    mentioned: undefined,
    ...patch,
  })
  await cleanup
  return epoch
}
async function saveAccounts (accounts: SavedAccount[]) {
  runtime.update({ accounts })
  await loginStorage.setItem(accountsKey, JSON.stringify(accounts)).catch(() => {})
}
/** Opens a saved account: its home snapshot at once, then its connection. */
async function enter (target: SavedAccount, epoch: number) {
  const config = defaultConfig
  await loginStorage.setItem(key, JSON.stringify({ session: target.session, config })).catch(() => {})
  await storage.setItem(lastAccountKey, JSON.stringify({ account: target.account })).catch(() => {})
  const startupSnapshot = await homeSnapshots.load(target.session.userID, config).catch(() => undefined)
  if (epoch !== runtime.generation)
    return
  runtime.update({ lastAccount: { account: target.account }, startupSnapshot,
    conversations: startupSnapshot?.conversations || [], conversationsLoaded: !!startupSnapshot, savedReadInfo: startupSnapshot?.readInfo })
  await connect(target.session, config)
}
/** 多账号: switches to another account signed in on this device, with no password asked. */
export async function switchAccount (userID: string) {
  const target = runtime.state.accounts?.find(item => item.session.userID === userID)
  if (!target || runtime.state.busy || runtime.state.session?.userID === userID)
    return
  const epoch = await leave({ status: 'connecting', error: '' })
  if (epoch === runtime.generation)
    await enter(target, epoch)
}
/** Keeps the name and photo the account list shows for a signed-in account. */
export function rememberAccountProfile (userID: string, name: string, faceURL?: string) {
  const accounts = runtime.state.accounts || []
  const entry = accounts.find(item => item.session.userID === userID)
  if (!entry || (entry.name === name && entry.faceURL === faceURL))
    return
  void saveAccounts(withAccount(accounts, { ...entry, name, ...(faceURL ? { faceURL } : {}) }))
}
/** Told before a session goes, with it (`onSigningOut`). */
const signingOut = new Set<(session: Session, chatURL: string) => Promise<void>>()
/** How long signing out waits for them: it goes on regardless. */
const SIGNING_OUT_WAIT = 3000
/** Signed out by the server (expired or kicked), not by the user: the encryption device stays. */
const authenticationLost = (reason?: MessageKey) => reason === 'session.expired' || reason === 'session.kicked'
/**
 * `listener` runs as someone signs out, while their session still works: what it gave the server
 * for this device (`system-calls.ios.ts`: the VoIP token) is taken back. Returns its removal.
 */
export function onSigningOut (listener: (session: Session, chatURL: string) => Promise<void>) {
  signingOut.add(listener)
  return () => {
    signingOut.delete(listener)
  }
}
// The chat server refused this sign-in's chat token (a password reset elsewhere, say): the OpenIM
// connection may stay up without an event, and nothing encrypted opens without it. A refusal of an
// earlier sign-in's token is late news and changes nothing.
const stopChatTokenWatch = onChatTokenRefused(chatToken => {
  if (chatToken === runtime.state.session?.chatToken)
    void logout('session.expired')
})
/**
 * Signs the account in use out and forgets it. `reason`: why, said on the login page (kept through
 * a reload). Signed out by the user, the app goes on with the next account signed in here, if any;
 * `everyone` forgets them all. Returns whether another account is now in use.
 * `keepEncryptionDevice`: the sign-out lost authentication only; the default for an expired or
 * kicked session. The device is not revoked, so its binding stays and signing in again can consume
 * pending key shares.
 */
export async function logout (reason?: MessageKey, { everyone = false, keepEncryptionDevice = authenticationLost(reason) } = {}) {
  const error = reason ? new ProductError(reason) : ''
  const previousSession = runtime.state.session
  const previousConfig = runtime.state.config
  if (!reason && previousSession && client.prepareLogout) {
    const generation = runtime.generation
    await client.prepareLogout()
    if (generation !== runtime.generation || runtime.state.session !== previousSession)
      return false
  }
  // Authentication lost (expired or kicked): the session no longer works, nothing can be taken back.
  if (!keepEncryptionDevice && previousSession && signingOut.size) {
    const generation = runtime.generation
    const listeners = [...signingOut].map(listener => listener(previousSession, previousConfig.chat).catch(() => {}))
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([Promise.all(listeners), new Promise(resolve => {
      timer = setTimeout(resolve, SIGNING_OUT_WAIT)
    })])
    clearTimeout(timer)
    // Something else signed in or out meanwhile: that one goes on.
    if (generation !== runtime.generation || runtime.state.session !== previousSession)
      return false
  }
  const rest = everyone ? [] : withoutAccount(runtime.state.accounts || [], previousSession?.userID || '')
  const epoch = await leave({ status: 'signedOut', error }, { keepEncryptionDevice })
  // What screens kept for the account (我的, 通话) goes with it, as its home snapshot does; read
  // alongside the rest, and done before another account starts.
  const forgetting = previousSession && forgetRemembered(storage, previousSession.userID).catch(() => {})
  await saveAccounts(rest)
  try {
    await loginStorage.removeItem(key)
    if (reason)
      await storage.setItem(signOutReasonKey, reason)
    if (previousSession)
      await homeSnapshots.remove(previousSession.userID, previousConfig)
  } catch {
    /* Signing out works when local storage is unavailable. */
  }
  await forgetting
  if (epoch !== runtime.generation)
    return false
  if (!reason && rest[0]) {
    await enter(rest[0], epoch)
    return true
  }
  runtime.update({ busy: false })
  return false
}
export async function openProtectedChatFile (media: EncryptedAttachmentDescriptor, role?: 'original' | 'thumbnail', purpose?: AttachmentPurpose) {
  if (!runtime.state.session || !client.openProtectedFile)
    throw new ProductError('session.signInFirst')
  return client.openProtectedFile(media, role, purpose)
}

export function captureOpenIMSession (userID: string): () => boolean {
  const generation = runtime.generation
  return () => generation === runtime.generation && runtime.state.session?.userID === userID
}

/**
 * What the iOS notifications (`push-notifications.ios.ts`) tell the server, while someone is signed
 * in. Best effort: a failure leaves the server as it was (the token is sent again on the next
 * connection; the foreground is said again with every catch-up).
 */
export const pushNotifications = {
  register: (token: string) => whileSignedIn(() => client.registerPushToken?.(token)),
  background: (background: boolean) => whileSignedIn(() => client.setBackground?.(background)),
  badge: (count: number) => whileSignedIn(() => client.setBadge?.(count)),
}

/**
 * The chat on screen. Its messages are read as they arrive, but its unread count in the store stays
 * at what came until the user leaves it; the icon's count leaves it out.
 */
export function useShownConversationID () {
  return useSyncExternalStore(runtime.subscribeActive, () => runtime.activeID, () => runtime.activeID)
}

async function whileSignedIn (call: () => Promise<unknown> | undefined) {
  if (!runtime.state.session)
    return
  try {
    await call()
  } catch {
    /* Said again later; see `pushNotifications`. */
  }
}

type OpenIMState = typeof runtime.state

/**
 * The store's state for a screen. Name the fields the screen reads: it then re-renders only when
 * one of them changes, not on every update of the store (a message in another chat, a status, a
 * read count). Without names it is the whole state, re-rendered on everything.
 */
export function useOpenIM (): OpenIMState
export function useOpenIM<K extends keyof OpenIMState> (...keys: K[]): Pick<OpenIMState, K>
export function useOpenIM (...keys: (keyof OpenIMState)[]) {
  const fields = keys.join(',')
  return useOpenIMSelector(state => {
    if (!keys.length)
      return state
    const picked: Partial<OpenIMState> = {}
    for (const key of keys)
      (picked as Record<string, unknown>)[key] = state[key]
    return picked
  }, [fields])
}

/**
 * What `select` takes from the store's state, re-rendering only when it changes: compared field by
 * field when it is a plain object, as a whole otherwise. `deps` are what `select` uses besides the
 * state (a chat's id).
 */
export function useOpenIMSelector<T> (select: (state: OpenIMState) => T, deps: readonly unknown[]): T {
  useEffect(() => {
    void restore()
  }, [])
  const cache = useRef<{ source: OpenIMState, deps: readonly unknown[], value: T }>(undefined)
  // Made on every render (it must see this render's `select`), and cheap: the same store state and
  // deps give back the value already taken.
  const getSnapshot = () => {
    const source = runtime.snapshot()
    const cached = cache.current
    if (cached && cached.source === source && sameList(cached.deps, deps))
      return cached.value
    const next = select(source)
    const value = cached && sameList(cached.deps, deps) && shallowEqual(cached.value, next) ? cached.value : next
    cache.current = { source, deps, value }
    return value
  }
  return useSyncExternalStore(runtime.subscribe, getSnapshot, getSnapshot)
}

function sameList (a: readonly unknown[], b: readonly unknown[]) {
  return a.length === b.length && a.every((item, index) => Object.is(item, b[index]))
}

function shallowEqual (a: unknown, b: unknown) {
  if (Object.is(a, b))
    return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b))
    return false
  return sameFields(a, b)
}

export function syncMessageReaders (conversationID: string, messageID: string, readCount: number, unreadCount: number, guard?: GroupMessageReadGuard) {
  runtime.syncMessageReaders(conversationID, messageID, readCount, unreadCount, guard)
}

/** Search pages stay separate so sparse hits cannot create gaps in chat history. */
/** Start local history retrieval before navigation; focus owns visible error reporting/retry. */
export function prefetchConversationHistory (id: string) {
  return messaging.loadHistory(id).catch(() => {
    // The focused conversation joins this request (or retries it) and reports current-session errors.
  })
}

export async function loadServerHistory (request: ServerHistoryRequest) {
  const { session, config } = runtime.state
  if (!session)
    throw new ProductError('session.signInFirst')
  const epoch = runtime.generation
  const revision = runtime.historyRevision?.[request.conversationID] || 0
  const result = await fetchServerHistory(session, config.chat, request)
  if (epoch !== runtime.generation || revision !== (runtime.historyRevision?.[request.conversationID] || 0))
    throw new ProductError('session.changedReload')
  return result
}

/**
 * A page of the server's history to find a message just sent in (`resolveExtraSequence`): the
 * newest 10 first, where it is, then on as the cursor says.
 */
export const serverSequencePage = (conversationID: string) => (cursor: string) =>
  loadServerHistory({ conversationID, cursor, ...(cursor ? {} : { limit: 10 }) })

async function recheckAttachmentDelivery (conversationID: string, message: import('../domain/types').IMMessage) {
  const epoch = runtime.generation
  let cursor = ''
  const visited = new Set<string>()
  while (true) {
    if (epoch !== runtime.generation)
      throw new ProductError('attachments.signInChanged')
    const page = await loadServerHistory({ conversationID, cursor })
    const delivered = page.messages.find(item => item.clientMsgID === message.clientMsgID)
    if (delivered)
      return true
    if (!page.hasMore)
      return false
    if (visited.has(page.cursor))
      throw new ProductError('attachments.deliveryUnknown')
    visited.add(page.cursor)
    cursor = page.cursor
  }
}

// A replaced store must stop consuming SDK events; the page SDK/session stay alive.
if (typeof module !== 'undefined' && module.hot)
  module.hot.dispose(() => {
    // Metro retains the hot object but invokes dispose without a data argument.
    stopHomeSnapshot()
    module.hot!.data = { snapshot: runtime.snapshot() }
    ++runtime.generation
    disposeEvents()
    stopChatTokenWatch()
    calls.reset('')
  })
/** The notice that signing in called off the account's deletion has been shown. */
export function deletionCancelNoticeShown () {
  runtime.update({ deletionCanceled: false })
}
