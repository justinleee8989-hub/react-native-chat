export type AuthenticatedMediaReader = (start: number, length: number, signal: AbortSignal) => Promise<Uint8Array<ArrayBuffer>>

/** Wait for cancelled transport work to settle before starting replacement
 * ranges. Seeking cannot exhaust the shared keys worker's request capacity.
 */
export function createMediaReadQueue (read: AuthenticatedMediaReader, current: () => boolean) {
  let active = true
  let draining = Promise.resolve()
  const requests = new Map<number, { controller: AbortController, job: Promise<Uint8Array<ArrayBuffer>> }>()
  const jobs = new Set<Promise<Uint8Array<ArrayBuffer>>>()
  const cancel = (id: number) => {
    const item = requests.get(id)
    if (!item)
      return
    requests.delete(id)
    item.controller.abort()
    draining = Promise.allSettled([draining, item.job]).then(() => {})
  }
  return {
    cancel,
    close () {
      active = false
      for (const id of requests.keys())
        cancel(id)
    },
    read (id: number, start: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
      if (!active || !current() || !Number.isSafeInteger(id) || id < 1 || requests.has(id)
        || requests.size >= 2 || jobs.size >= 8 || !Number.isSafeInteger(start) || start < 0
        || !Number.isSafeInteger(length) || length < 1 || length > 65536)
        return Promise.reject(new Error('Media reader is unavailable'))
      const controller = new AbortController()
      const previous = draining
      const job = Promise.resolve().then(async () => {
        if (controller.signal.aborted)
          throw new Error('Media read was cancelled')
        await previous
        if (!active || !current() || controller.signal.aborted)
          throw new Error('Media reader is unavailable')
        const bytes = await read(start, length, controller.signal)
        if (!active || !current() || controller.signal.aborted || bytes.byteLength !== length) {
          bytes.fill(0)
          throw new Error('Media reader is unavailable')
        }
        return bytes
      })
      requests.set(id, { controller, job })
      jobs.add(job)
      const release = () => {
        jobs.delete(job)
        if (requests.get(id)?.controller === controller)
          requests.delete(id)
      }
      void job.then(release, release)
      return job
    },
  }
}
