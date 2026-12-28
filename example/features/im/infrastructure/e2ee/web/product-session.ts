import type { EncryptedAttachmentDescriptor } from '../../../domain/types.ts'
import { deviceIDFrom } from '../../../e2ee/binary.ts'
import { isDesktopApp } from '../../../shared/desktop-app'
import { diagnostic } from '../../../shared/diagnostics'
import type { E2EETransport } from '../api-transport.ts'
import { ciphertextSize } from '../attachment-object.ts'
import type { DeliverySDK } from '../group-keys/chat.ts'
import { createGroupKeySession, type EncryptionDevice, type EncryptionStatus } from '../group-keys/session.ts'
import { createMediaObjectAccess, mediaURLProtocols } from '../media-object-access.ts'
import { bindAccountTransport } from './account-context.ts'
import { createWebComposerDrafts } from './composer-drafts.ts'
import type { DesktopMediaBridge } from './desktop-media.ts'
import { desktopVault, vaultGroups, vaultKeys } from './desktop-vault-client.ts'
import { exportAuthenticatedFile, type AuthenticatedFileSink } from './file-export.ts'
import { createGroupKeyAttachments, type WebAttachmentSDK } from './group-key-attachments.ts'
import { createWebKeyStores } from './key-stores.ts'
import { openKeysWorker } from './keys-client.ts'
import { mountProtectedMediaPlayer } from './media-player.ts'
import { createWebMessageDrafts } from './message-drafts.ts'
import { createWebMessageEvents } from './message-events.ts'
import { keptPreview } from './preview-cache.ts'
import { createSessionInvalidation } from './session-invalidation.ts'

const keysWorkerPath = '/xim-e2ee/v9/keys-worker.js'

export type WebEncryptionStatus = EncryptionStatus
export type WebEncryptionDevice = EncryptionDevice

/** One signed-in account on this browser, on group keys (design 2026-12-02). Fixed same-origin assets only. */
export function createWebProductSession (input: E2EETransport, sdk: () => Promise<DeliverySDK & WebAttachmentSDK>, notification: string, objectAPIURL?: string) {
  if (typeof window === 'undefined' || !globalThis.isSecureContext)
    throw new Error('Protected Web messaging is unavailable')
  let active = true
  let leaving = false
  const original = bindAccountTransport(input)
  const auth = { ...original, current: () => active && original.current() }
  const alive = () => auth.current() && !leaving
  const self = auth.session.userID
  const invalidation = createSessionInvalidation(alive, () => diagnostic('E2EELifecycle', { phase: 'consumer-close-failed' }))
  const desktop = isDesktopApp
  const platform = desktop ? 'macOS' : 'Web'
  const mediaBridge = (window as Window & { ximEncryptedMedia?: DesktopMediaBridge }).ximEncryptedMedia
  const resolveMedia = createMediaObjectAccess({ apiURL: objectAPIURL, token: auth.session.imToken, current: auth.current })
  const drafts = createWebComposerDrafts(self, auth.current)
  const players = new Set<() => void>()
  const revokePlayers = () => {
    const selected = [...players]
    players.clear()
    for (const close of selected)
      try {
        close()
      } catch {
        diagnostic('E2EEMedia', { phase: 'player-close-failed' })
      }
  }

  const worker = openKeysWorker(new Worker(keysWorkerPath, { type: 'module', name: 'xim-e2ee-keys' }))
  // In the desktop app the key vault runs every key call (the page holds handles, not secrets);
  // the page's worker still opens and seals attachment chunks with their file keys.
  const vault = desktopVault()
  const keys = vault ? vaultKeys(vault) : worker.keys
  const attachments = createGroupKeyAttachments({ self, current: alive, seal: worker.sealMedia, sdk })
  const core = createGroupKeySession({
    auth, alive, keys, stores: createWebKeyStores({ userID: self, baseURL: auth.baseURL }, auth.current), platform,
    draftDevice: deviceIDFrom(crypto.getRandomValues(new Uint8Array(16))), sdk, notification, upload: message => attachments.upload(message),
    sha256: async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())),
    sha512: async bytes => new Uint8Array(await crypto.subtle.digest('SHA-512', bytes.slice())),
    vaultGroups: vault && vaultGroups(vault, auth),
  })
  const chat = core.chat
  const events = createWebMessageEvents(chat, auth.current)
  const check = () => {
    if (!alive())
      throw new Error('The signed-in account changed')
  }
  const actions = {
    ...core.actions,
    beginLogout () {
      leaving = true
    },
    async prepareLogout () {
      leaving = true
      await chat.quiesce()
    },
  }
  return {
    async prepareLogout () {
      leaving = true
      invalidation.invalidate()
      drafts.clearAll()
      revokePlayers()
      events.dispose()
      await chat.quiesce()
    },
    onInvalidated: invalidation.subscribe,
    drafts,
    messages: createWebMessageDrafts(self, alive),
    events,
    actions,
    chat,
    session: core.session,
    async exportFile (input: EncryptedAttachmentDescriptor, sink: AuthenticatedFileSink, foreground: () => boolean) {
      const media = structuredClone(input)
      const controller = new AbortController()
      const cancel = () => controller.abort()
      players.add(cancel)
      try {
        const resolved = await resolveMedia(media, 'original', controller.signal)
        await exportAuthenticatedFile(media.size, (offset, length) => worker.readMedia(resolved, offset, length, 'original', controller.signal), sink,
          () => !controller.signal.aborted && alive() && foreground())
      } catch (error) {
        await sink.abort().catch(() => {})
        throw error
      } finally {
        players.delete(cancel)
      }
    },
    async mountMedia (frame: HTMLIFrameElement, input: EncryptedAttachmentDescriptor, failed: () => void = () => {}, role: 'original' | 'thumbnail' = 'original') {
      const media = structuredClone(input)
      check()
      if (desktop && mediaBridge?.version !== 2)
        throw new Error('Desktop media bridge is unavailable')
      const display = role === 'thumbnail' ? { ...media, kind: 'image' as const, mime: 'image/jpeg', url: media.thumb!, size: media.thumbSize! } : media
      // A thumbnail kept on this device opens with no network at all: not even its access URL.
      const previewKey = role === 'thumbnail' ? media.thumb : undefined
      let kept: Promise<boolean> | undefined
      const release = mountProtectedMediaPlayer(frame, display, async (start, length, signal) => {
        kept ??= previewKey ? keptPreview(previewKey, ciphertextSize(media.thumbSize!)).then(Boolean) : Promise.resolve(false)
        const resolved = await kept ? media : await resolveMedia(media, role, signal)
        check()
        return worker.readMedia(resolved, start, length, role, signal, previewKey)
      }, alive, { protocols: mediaURLProtocols(objectAPIURL), failed, desktop: desktop ? mediaBridge : undefined })
      const close = () => {
        release(); players.delete(close)
      }
      players.add(close)
      return close
    },
    async setup () {
      return core.actions.status()
    },
    /** This browser waits for another device of the account to approve it. */
    pairingReceiver: (options: Parameters<typeof core.pairingReceiver>[0]) => core.pairingReceiver(options),
    async close () {
      active = false
      invalidation.invalidate()
      events.dispose()
      drafts.dispose()
      revokePlayers()
      await chat.quiesce()
      core.dispose()
      worker.close()
    },
  }
}
