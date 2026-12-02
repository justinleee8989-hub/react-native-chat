type Reservation = { ready: Promise<void>, release: () => void }
type Waiter = { media: boolean, grant: () => void, reject: (error: Error) => void }

/** Wait before transport submission, never retry an uncertain mutation. Bound
 * retained operations and keep at most one media read in the three IPC slots.
 */
export function createWorkerAdmission (current: () => boolean) {
  let active = true
  let scheduled = 0
  let reading: Reservation | undefined
  const waiting = new Set<Waiter>()
  const unavailable = () => new Error('Encryption worker must be reopened')
  const close = () => {
    active = false
    for (const item of waiting)
      item.reject(unavailable())
  }
  const drain = () => {
    if (!active || !current()) {
      close()
      return
    }
    for (const item of waiting) {
      if (scheduled >= 3)
        break
      if (!item.media || !reading)
        item.grant()
    }
  }
  const enqueue = (media: boolean, signal?: AbortSignal): Reservation => {
    if (signal?.aborted)
      throw new Error('Media read was cancelled')
    if (!active || !current())
      throw unavailable()
    if (waiting.size >= 16)
      throw new Error('Encryption worker queue is full')
    let state: 'waiting' | 'granted' | 'released' = 'waiting'
    let resolveReady: () => void
    let rejectReady: (error: Error) => void
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })
    // Invalid input can release a reservation before its caller awaits ready.
    void ready.catch(() => {})
    const cleanup = () => {
      waiting.delete(item)
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const item: Waiter = {
      media,
      grant () {
        cleanup()
        state = 'granted'
        scheduled++
        if (media)
          reading = reservation
        resolveReady()
      },
      reject (error) {
        if (state !== 'waiting')
          return
        cleanup()
        state = 'released'
        rejectReady(error)
      },
    }
    const abort = () => {
      item.reject(new Error('Media read was cancelled'))
      drain()
    }
    const timer = setTimeout(() => {
      item.reject(new Error('Encryption worker queue timed out'))
      drain()
    }, 35000)
    const reservation: Reservation = {
      ready,
      release () {
        if (state === 'released')
          return
        if (state === 'waiting') {
          item.reject(new Error('Encryption operation was cancelled before submission'))
        } else {
          state = 'released'
          scheduled--
          if (media)
            reading = undefined
        }
        drain()
      },
    }
    waiting.add(item)
    signal?.addEventListener('abort', abort, { once: true })
    drain()
    return reservation
  }
  return {
    close,
    reserve: () => enqueue(false),
    releaseMedia: () => reading?.release(),
    async media (signal?: AbortSignal): Promise<void> {
      await enqueue(true, signal).ready
    },
  }
}
