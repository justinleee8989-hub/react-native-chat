import type { EncryptedAttachmentDescriptor } from '../../domain/types.ts'

interface Options {
  apiURL?: string
  token: string
  current: () => boolean
  fetch?: typeof globalThis.fetch
}

/**
 * Schemes an encrypted object URL may use. HTTPS only, unless the app itself talks to its API over
 * plain HTTP (a local or test server, which release builds refuse): then every message, token and
 * object already travels that way, and refusing http objects only left received photos unshown.
 */
export function mediaURLProtocols (apiURL?: string): readonly string[] {
  try {
    return apiURL && new URL(apiURL).protocol === 'http:' ? ['https:', 'http:'] : ['https:']
  } catch {
    return ['https:']
  }
}

function secureURL (value: string, protocols: readonly string[]) {
  const url = new URL(value)
  if (!protocols.includes(url.protocol) || url.username || url.password || url.hash || value.length > 8192)
    throw new Error('Invalid encrypted object URL')
  return url
}

/** Resolve the configured OpenIM object entry, never an arbitrary redirect.
 * The IM token stays at that API; only the HTTPS ciphertext URL reaches readers.
 */
export function createMediaObjectAccess (options: Options) {
  const { apiURL, token, current } = options
  const request = options.fetch ?? globalThis.fetch
  const base = apiURL ? new URL(`${apiURL.replace(/\/$/, '')}/`) : undefined
  const prefix = base ? `${base.pathname}object/` : undefined
  const protocols = mediaURLProtocols(apiURL)
  const cache = new Map<string, { url: string, until: number }>()
  const check = (signal?: AbortSignal) => {
    if (!current() || signal?.aborted)
      throw new Error('Encrypted media request is no longer active')
  }
  const resolve = async (value: string, signal?: AbortSignal): Promise<string> => {
    check(signal)
    const url = secureURL(value, protocols)
    if (!base || url.origin !== base.origin || !url.pathname.startsWith(prefix!))
      return value
    if (!protocols.includes(base.protocol) || base.username || base.password || base.search || base.hash || !token || url.search)
      throw new Error('Invalid encrypted object API')
    const name = decodeURIComponent(url.pathname.slice(prefix!.length))
    if (!name || name.length > 4096 || /[\u0000-\u001f\u007f]/.test(name))
      throw new Error('Invalid encrypted object name')
    const retained = cache.get(value)
    if (retained && retained.until > performance.now())
      return retained.url
    cache.delete(value)
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal?.addEventListener('abort', abort)
    const timer = setTimeout(abort, 15000)
    try {
      check(signal)
      const response = await request(new URL('object/access_url', base).href, {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', token, operationID: `xim-e2ee-object-${Date.now()}` },
        body: JSON.stringify({ name }), signal: controller.signal,
      })
      check(signal)
      const result = await response.json()
      check(signal)
      if (!response.ok || result?.errCode !== 0 || typeof result.data?.url !== 'string')
        throw new Error('Encrypted object access failed')
      const direct = result.data.url as string
      const target = secureURL(direct, protocols)
      if (target.origin === base.origin && target.pathname.startsWith(prefix!))
        throw new Error('Encrypted object API returned another redirect entry')
      const expires = result.data.expireTime
      if (typeof expires !== 'number' || !Number.isSafeInteger(expires) || expires <= 0)
        throw new Error('Invalid encrypted object access lifetime')
      const duration = Math.max(0, Math.min(60000, expires - Date.now() - 5000))
      if (cache.size >= 32)
        cache.delete(cache.keys().next().value!)
      cache.set(value, { url: direct, until: performance.now() + duration })
      return direct
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      controller.abort()
    }
  }
  return async (input: EncryptedAttachmentDescriptor, role: 'original' | 'thumbnail' = 'original', signal?: AbortSignal) => {
    const media = structuredClone(input)
    if (role === 'thumbnail') {
      if (!media.thumb)
        throw new Error('Encrypted thumbnail is unavailable')
      media.thumb = await resolve(media.thumb, signal)
    } else {
      media.url = await resolve(media.url, signal)
    }
    check(signal)
    return media
  }
}
