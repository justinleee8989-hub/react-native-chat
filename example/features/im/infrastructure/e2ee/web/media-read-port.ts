import { createMediaReadQueue, type AuthenticatedMediaReader } from './media-read-queue.ts'
const type = 'xim:media:range'

/** Ports are transferred directly to one authorized player, never broadcast.
 * Bound outstanding reads and transfer ownership; late/cancelled bytes are wiped.
 */
export function serveMediaReadPort (port: MessagePort, read: AuthenticatedMediaReader, current: () => boolean) {
  let active = true
  let last = 0
  const reads = createMediaReadQueue(read, current)
  const pending = new Set<number>()
  const close = () => {
    if (!active)
      return
    active = false
    pending.clear()
    reads.close()
    try {
      port.postMessage({ type, closed: true })
    } catch {} finally {
      port.close()
    }
  }
  port.onmessage = event => {
    const value = event.data
    if (!active || !current()) {
      close()
      return
    }
    if (value?.type === type && value.closed === true) {
      close()
      return
    }
    if (value?.type === type && value.cancel === true && Number.isSafeInteger(value.id)) {
      pending.delete(value.id)
      reads.cancel(value.id)
      return
    }
    if (value?.type !== type || !Number.isSafeInteger(value.id) || value.id !== last + 1
      || !Number.isSafeInteger(value.start) || value.start < 0 || !Number.isSafeInteger(value.length)
      || value.length < 1 || value.length > 65536 || pending.size >= 2) {
      close()
      return
    }
    last = value.id
    pending.add(value.id)
    void reads.read(value.id, value.start, value.length).then(bytes => {
      try {
        if (!active || !current() || !pending.has(value.id))
          return
        if (bytes.byteLength !== value.length)
          throw new Error('Invalid authenticated media size')
        port.postMessage({ type, id: value.id, bytes }, [bytes.buffer])
      } finally {
        if (bytes.byteLength)
          bytes.fill(0)
      }
    }).catch(() => {
      if (active && pending.has(value.id))
        try {
          port.postMessage({ type, id: value.id, failed: true })
        } catch {
          close()
        }
    }).finally(() => {
      pending.delete(value.id)
    })
  }
  port.onmessageerror = close
  port.start()
  return close
}

export function attachMediaReadPort (port: MessagePort, onClose: () => void = () => {}) {
  let active = true
  let sequence = 0
  const pending = new Map<number, { length: number, resolve: (bytes: ArrayBuffer) => void, fail: () => void, cleanup: () => void }>()
  const close = () => {
    if (!active)
      return
    active = false
    for (const item of pending.values()) {
      item.cleanup()
      item.fail()
    }
    pending.clear()
    try {
      port.postMessage({ type, closed: true })
    } catch {} finally {
      port.close()
    }
    onClose()
  }
  port.onmessage = event => {
    const value = event.data
    const bytes = value?.bytes instanceof Uint8Array ? value.bytes : undefined
    try {
      if (!active || value?.type !== type || value.closed) {
        close()
        return
      }
      const item = pending.get(value.id)
      if (!item)
        return
      pending.delete(value.id)
      item.cleanup()
      if (!value.failed && bytes?.byteLength === item.length) {
        // Transfer into the response so the message buffer can be cleared here.
        const owned = structuredClone(bytes.buffer, { transfer: [bytes.buffer] })
        item.resolve(owned)
      } else {
        item.fail()
      }
    } finally {
      if (bytes?.byteLength)
        bytes.fill(0)
    }
  }
  port.onmessageerror = close
  port.start()
  return {
    current: () => active,
    close,
    read (start: number, length: number, signal: AbortSignal): Promise<ArrayBuffer> {
      if (!active || signal.aborted || pending.size >= 2 || !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length < 1 || length > 65536)
        return Promise.reject(new Error('Media reader is unavailable'))
      const id = ++sequence
      return new Promise((resolve, reject) => {
        const abort = () => {
          const item = pending.get(id)
          if (!item)
            return
          pending.delete(id)
          item.cleanup()
          item.fail()
          try {
            port.postMessage({ type, id, cancel: true })
          } catch {
            close()
          }
        }
        const timer = setTimeout(abort, 35000)
        const cleanup = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
        }
        pending.set(id, { length, resolve, cleanup, fail: () => reject(new Error('Authenticated media is unavailable')) })
        signal.addEventListener('abort', abort, { once: true })
        try {
          port.postMessage({ type, id, start, length })
        } catch {
          close()
        }
      })
    },
  }
}
