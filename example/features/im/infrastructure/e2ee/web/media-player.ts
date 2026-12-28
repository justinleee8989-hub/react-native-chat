import type { EncryptedAttachmentDescriptor } from '../../../domain/types.ts'
import { encodeHex } from '../../../e2ee/binary.ts'
import { openDesktopMedia, type DesktopMediaBridge } from './desktop-media.ts'
import { encodeWebMediaDescriptor } from './media-command.ts'
import { serveMediaReadPort } from './media-read-port.ts'
import type { AuthenticatedMediaReader } from './media-read-queue.ts'

export const protectedPlayerPath = '/xim-e2ee/v9/media/player.html'

/** A fixed, separately controlled iframe keeps its media service worker scoped
 * away from the application. Neither object URLs nor whole-file Blobs are used.
 * `protocols` is required (mediaURLProtocols): a caller that left it out would check another rule.
 */
export function mountProtectedMediaPlayer (
  frame: HTMLIFrameElement, media: EncryptedAttachmentDescriptor, read: AuthenticatedMediaReader, current: () => boolean,
  { protocols, failed = () => {}, desktop }: { protocols: readonly string[], failed?: () => void, desktop?: DesktopMediaBridge }
) {
  encodeWebMediaDescriptor(media, protocols).fill(0)
  const token = encodeHex(crypto.getRandomValues(new Uint8Array(16)))
  let active = true
  let connected = false
  let release: (() => void) | undefined
  const timeout = setTimeout(() => {
    close(); failed()
  }, 35000)
  const close = () => {
    if (!active)
      return
    active = false
    clearTimeout(timeout)
    window.removeEventListener('message', ready)
    try {
      release?.()
    } finally {
      frame.src = 'about:blank'
    }
  }
  const ready = (event: MessageEvent) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow || event.data?.token !== token)
      return
    if (event.data.type === 'xim:media:failed') {
      close()
      failed()
      return
    }
    if (event.data.type === 'xim:media:playing') {
      clearTimeout(timeout)
      return
    }
    if (event.data.type !== 'xim:media:ready')
      return
    if (!active || !current() || connected) {
      close()
      return
    }
    connected = true
    if (desktop) {
      void openDesktopMedia(desktop, { size: media.size, mime: media.mime }, read, () => active && current()).then(lease => {
        if (!active || !current()) {
          lease.close()
          return
        }
        release = lease.close
        frame.contentWindow!.postMessage({ type: 'xim:media:desktop', token, size: media.size, mime: media.mime, uri: lease.uri }, location.origin)
      }).catch(() => {
        close(); failed()
      })
      return
    }
    const channel = new MessageChannel()
    release = serveMediaReadPort(channel.port1, read, () => active && current())
    frame.contentWindow!.postMessage({ type: 'xim:media:connect', token, size: media.size, mime: media.mime }, location.origin, [channel.port2])
  }
  window.addEventListener('message', ready)
  frame.referrerPolicy = 'no-referrer'
  // Not an isolation boundary: with allow-scripts and allow-same-origin the player could lift its own
  // sandbox (Chromium warns about this). It has to stay same-origin: it registers the media service
  // worker in its own origin, and on desktop it only plays app://xim capabilities. What keeps it
  // safe is that it is the app's own static file under its own CSP (script-src 'self'); media bytes
  // only reach <video>, <audio> and <img>. The sandbox still keeps it from popups, forms and
  // navigating the app. Real isolation would need the player on another site (2026-12-26).
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  frame.src = protectedPlayerPath + '#' + token
  return close
}
