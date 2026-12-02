const allowedTypes = new Set(['audio/aac', 'audio/flac', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'video/mp4', 'video/ogg', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

function rangeOf (text, size) {
  if (text.length > 128) return
  const match = /^bytes=(\d*)-(\d*)$/i.exec(text.trim())
  if (!match || (!match[1] && !match[2])) return
  const total = BigInt(size)
  if (!match[1]) {
    const requested = BigInt(match[2])
    if (requested === 0n) return
    const length = Number(requested < total ? requested : total)
    return { start: size - length, length }
  }
  const start = BigInt(match[1])
  const end = match[2] ? BigInt(match[2]) : total - 1n
  if (start >= total || end < start) return
  return { start: Number(start), length: Number((end < total ? end : total - 1n) - start + 1n) }
}

function mediaResponse (source, request) {
  const headers = new Headers({ 'Cache-Control': 'no-store, private', 'Content-Type': source.mime, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' })
  if (!source.current()) return new Response(null, { status: 404, headers })
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { ...Object.fromEntries(headers), Allow: 'GET, HEAD' } })
  let range = { start: 0, length: source.size }
  let status = 200
  const text = request.headers.get('Range')
  if (request.method === 'GET' && text !== null && !request.headers.has('If-Range')) {
    range = rangeOf(text, source.size)
    if (!range) { headers.set('Content-Range', `bytes */${source.size}`); return new Response(null, { status: 416, headers }) }
    status = 206
    headers.set('Content-Range', `bytes ${range.start}-${range.start + range.length - 1}/${source.size}`)
  }
  headers.set('Content-Length', String(range.length))
  if (request.method === 'HEAD') return new Response(null, { status, headers })
  const controller = new AbortController()
  const abort = () => controller.abort()
  request.signal.addEventListener('abort', abort, { once: true })
  if (request.signal.aborted) abort()
  let offset = range.start
  const end = offset + range.length
  const release = () => { request.signal.removeEventListener('abort', abort); controller.abort() }
  const body = new ReadableStream({ type: 'bytes',
    async pull (output) {
      let bytes
      try {
        if (controller.signal.aborted || !source.current()) throw new Error('Media unavailable')
        const length = Math.min(65536, end - offset)
        bytes = await source.read(offset, length, controller.signal)
        if (controller.signal.aborted || !source.current() || bytes.byteLength !== length) throw new Error('Media unavailable')
        output.enqueue(bytes)
        offset += length
        if (offset === end) { release(); output.close() }
      } catch {
        release()
        output.error(new Error('Authenticated media is unavailable'))
      } finally {
        if (bytes?.byteLength) bytes.fill(0)
      }
    },
    cancel: release,
  }, { highWaterMark: 0 })
  return new Response(body, { status, headers })
}
module.exports = { allowedTypes, mediaResponse }
