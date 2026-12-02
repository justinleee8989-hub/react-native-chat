import { createMediaReadQueue, type AuthenticatedMediaReader } from './media-read-queue.ts'

export interface DesktopMediaBridge {
  version: 2
  open: (metadata: { size: number, mime: string }, read: (id: number, start: number, length: number) => Promise<Uint8Array<ArrayBuffer>>, cancel: (id: number) => void) => Promise<{ token: string, uri: string }>
  release: (token: string) => void
}

export async function openDesktopMedia (
  bridge: DesktopMediaBridge, metadata: { size: number, mime: string },
  read: AuthenticatedMediaReader, current: () => boolean
) {
  if (bridge.version !== 2 || !current())
    throw new Error('Desktop media is unavailable')
  const fixed = { ...metadata }
  let active = true
  const reads = createMediaReadQueue(read, () => active && current())
  const close = () => {
    active = false; reads.close()
  }
  try {
    const lease = await bridge.open(fixed, (id, start, length) => {
      if (length > fixed.size - start)
        return Promise.reject(new Error('Desktop media is unavailable'))
      return reads.read(id, start, length)
    }, reads.cancel)
    if (!/^[a-f0-9]{64}$/.test(lease.token) || lease.uri !== 'app://xim/__xim_e2ee_media/' + lease.token || !current()) {
      bridge.release(lease.token)
      throw new Error('Invalid desktop media capability')
    }
    return { uri: lease.uri, close: () => {
      close(); bridge.release(lease.token)
    } }
  } catch (error) {
    close()
    throw error
  }
}
