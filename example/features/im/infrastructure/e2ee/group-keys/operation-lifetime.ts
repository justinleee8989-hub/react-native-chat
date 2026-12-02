/** Account-owned asynchronous work must settle before the final backup. Closing
 * rejects new work; callers invalidate their guards before awaiting this barrier.
 */
export function createOperationLifetime () {
  let closed = false
  const pending = new Set<Promise<unknown>>()
  return {
    run<T> (work: () => Promise<T>): Promise<T> {
      if (closed)
        return Promise.reject(new Error('Encryption operations are closing'))
      const operation = Promise.resolve().then(() => {
        if (closed)
          throw new Error('Encryption operations are closing')
        return work()
      })
      pending.add(operation)
      const release = () => {
        pending.delete(operation)
      }
      void operation.then(release, release)
      return operation
    },
    async close () {
      closed = true
      await Promise.allSettled([...pending])
    },
  }
}
