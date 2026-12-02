  const original = createNativeMediaReadLease;
  const log = (event, detail = {}) => console.info('[XIM QA media]', JSON.stringify({ event, time: Date.now(), ...detail }))
  const messages = ['Media reader is unavailable', 'Media read was cancelled', 'Encrypted media request is no longer active', 'Invalid encrypted media range', 'Object storage did not return the requested encrypted range', 'Encrypted range length does not match', 'Encrypted range exceeds its authenticated size', 'Encrypted range is truncated', 'Invalid authenticated range length']
  let sequence = 0
  exports.createNativeMediaReadLease = function(options) {
    const lease = ++sequence
    log('create', { lease, size: options.media.size })
    const result = original({ ...options,
      read: async (...args) => {
        const detail = { lease, start: args[1], length: args[2] }
        log('read', detail)
        try {
          const bytes = await options.read(...args)
          log('read-done', { ...detail, bytes: bytes.byteLength })
          return bytes
        } catch (error) {
          log('read-error', { ...detail, tag: ['Busy','Media','Storage','Identity','Group'].includes(error?.tag) ? error.tag : 'other', reason: messages.indexOf(error?.message), aborted: args[4]?.aborted === true })
          throw error
        }
      },
      respond: async (...args) => {
        log('respond', { lease, bytes: args[2]?.length ?? null })
        try { return await options.respond(...args) }
        catch (error) { log('respond-error', { lease }); throw error }
      },
      failed: () => { log('failed', { lease }); return options.failed() },
    })
    return {
      receive: value => { log('receive', { lease, start: value.start, length: value.length }); return result.receive(value) },
      cancel: value => { log('cancel', { lease }); return result.cancel(value) },
      close: () => { log('close', { lease }); return result.close() },
    }
  }
