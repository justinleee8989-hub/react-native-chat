export interface AuthenticatedMediaSource {
  size: number
  mime: string
  current: () => boolean
  /** Return an owned buffer only after authenticating the complete cipher chunk. */
  read: (start: number, length: number, signal: AbortSignal) => Promise<ArrayBuffer>
}

const chunkBytes = 64 * 1024
const playableTypes = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
  'audio/aac', 'audio/flac', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm',
  'video/mp4', 'video/ogg', 'video/quicktime', 'video/webm',
])

function byteRange (header: string, size: number): { start: number, length: number } | undefined {
  if (header.length > 128)
    return undefined
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim())
  if (!match || (!match[1] && !match[2]))
    return undefined
  const total = BigInt(size)
  if (!match[1]) {
    const suffix = BigInt(match[2])
    if (suffix === 0n)
      return undefined
    const length = Number(suffix < total ? suffix : total)
    return { start: size - length, length }
  }
  const start = BigInt(match[1])
  const end = match[2] ? BigInt(match[2]) : total - 1n
  if (start >= total || end < start)
    return undefined
  const last = end < total ? end : total - 1n
  return { start: Number(start), length: Number(last - start + 1n) }
}

function streamRange (
  source: AuthenticatedMediaSource, start: number, length: number, signal: AbortSignal
): ReadableStream<Uint8Array> {
  const pending = new AbortController()
  let stopped = false
  let offset = start
  const end = start + length
  let controller: ReadableByteStreamController
  const release = () => {
    stopped = true
    signal.removeEventListener('abort', abort)
    pending.abort()
  }
  const fail = () => {
    if (!stopped) {
      release()
      controller.error(new Error('Encrypted media stream is unavailable'))
    }
  }
  const abort = () => fail()
  return new ReadableStream({
    type: 'bytes',
    start (value) {
      controller = value
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted || !source.current())
        fail()
    },
    async pull () {
      let plaintext: Uint8Array<ArrayBuffer> | undefined
      try {
        if (stopped)
          return
        if (!source.current() || signal.aborted)
          throw new Error('Inactive media session')
        const size = Math.min(chunkBytes, end - offset)
        plaintext = new Uint8Array(await source.read(offset, size, pending.signal))
        if (stopped || !source.current() || signal.aborted || plaintext.byteLength !== size)
          throw new Error('Unavailable authenticated bytes')
        // A byte stream transfers ownership to the reader, detaching our buffer.
        // highWaterMark=0 avoids decrypting ahead of a player's actual demand.
        controller.enqueue(plaintext)
        offset += size
        if (offset === end) {
          release()
          controller.close()
        }
      } catch {
        fail()
      } finally {
        if (plaintext?.byteLength)
          plaintext.fill(0)
      }
    },
    cancel () {
      release()
    },
  }, { highWaterMark: 0 })
}

/**
 * The caller must authorize the requesting player/client before selecting a
 * source. This is a response adapter, not a public URL or service-worker route.
 * Never store its plaintext body in CacheStorage, a Blob or a temporary file.
 */
export function authenticatedMediaResponse (
  source: AuthenticatedMediaSource,
  request: Pick<Request, 'method' | 'headers' | 'signal'>
): Response {
  if (!Number.isSafeInteger(source.size) || source.size < 1 || !source.current() || request.signal.aborted)
    throw new Error('Encrypted media source is unavailable')
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store, private',
    'Content-Type': playableTypes.has(source.mime) ? source.mime : 'application/octet-stream',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  })
  if (!['GET', 'HEAD'].includes(request.method)) {
    headers.set('Allow', 'GET, HEAD')
    return new Response(null, { status: 405, headers })
  }
  let range = { start: 0, length: source.size }
  let status = 200
  const requested = request.headers.get('Range')
  // No validators are published for these short-lived, authorized streams.
  // An If-Range condition therefore cannot match; serve the full representation.
  if (request.method === 'GET' && requested !== null && !request.headers.has('If-Range')) {
    const selected = byteRange(requested, source.size)
    if (!selected) {
      headers.set('Content-Range', `bytes */${source.size}`)
      return new Response(null, { status: 416, headers })
    }
    range = selected
    status = 206
    headers.set('Content-Range', `bytes ${range.start}-${range.start + range.length - 1}/${source.size}`)
  }
  headers.set('Content-Length', String(range.length))
  return new Response(request.method === 'HEAD' ? null : streamRange(source, range.start, range.length, request.signal), { status, headers })
}
