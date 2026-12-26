// Content-Security-Policy of the desktop app's own page (app://xim), so that a script injected
// into it (an XSS in rendered content, a Chromium bug) can neither load more code nor send the
// device key or decrypted messages anywhere but the configured XIM servers
// (docs/openim/FRONTEND_SECURITY_REVIEW_2026-12-24.md, 中-2).

/**
 * The servers the Web build talks to, read the way `features/im/config.ts` reads them: the same
 * EXPO_PUBLIC_* variables (inlined into the export), with the same local defaults.
 * XIM_DESKTOP_CONNECT_ORIGINS adds origins the server hands out at run time when they are not on
 * those hosts (object storage, LiveKit), separated by commas or spaces.
 */
function desktopServers (env = process.env) {
  return {
    chat: env.EXPO_PUBLIC_OPENIM_CHAT_URL || 'http://127.0.0.1:10008',
    api: env.EXPO_PUBLIC_OPENIM_API_URL || 'http://127.0.0.1:10002',
    ws: env.EXPO_PUBLIC_OPENIM_WS_URL || 'ws://127.0.0.1:10001',
    extra: String(env.XIM_DESKTOP_CONNECT_ORIGINS ?? '').split(/[\s,]+/).filter(Boolean),
  }
}

const counterpart = { 'http:': 'ws:', 'https:': 'wss:', 'ws:': 'http:', 'wss:': 'https:' }

/** One origin of a server URL; anything but a plain http(s)/ws(s) URL is refused. */
function serverOrigin (value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`Not a server URL: ${value}`)
  }
  if (!counterpart[url.protocol] || url.username || url.password || !url.hostname)
    throw new Error(`Not a server URL: ${value}`)
  return url
}

/**
 * The origins the page may connect to: each configured server, plus the same host over the other
 * transport (https ↔ wss), since LiveKit and the IM gateway sit behind the same host and path
 * routing (`wss://<host>/rtc` next to `https://<host>/chat-api`).
 */
function connectOrigins ({ chat, api, ws, extra = [] }) {
  const origins = new Set()
  for (const value of [chat, api, ws, ...extra]) {
    const url = serverOrigin(value)
    origins.add(url.origin)
    origins.add(`${counterpart[url.protocol]}//${url.host}`)
  }
  return [...origins].sort()
}

/** Exactly an origin as `connectOrigins` writes it: no path, wildcard, quote or separator. */
function isOrigin (value) {
  try {
    const url = new URL(value)
    return !!counterpart[url.protocol] && `${url.protocol}//${url.host}` === value && /^[a-z0-9.:[\]-]+$/i.test(url.host)
  } catch {
    return false
  }
}

/** The policy of the app's HTML. `connect` are origins from `connectOrigins` (package.json ximConnect). */
function contentSecurityPolicy ({ connect = [] } = {}) {
  for (const origin of connect) {
    if (typeof origin !== 'string' || !isOrigin(origin))
      throw new Error('Invalid connect origin in the desktop policy')
  }
  // Avatars come straight from the servers as <img>; nothing else is loaded from them.
  const images = connect.filter(origin => /^https?:/.test(origin))
  return [
    "default-src 'none'",
    // The bundle has no inline script; wasm (OpenIM SDK, sql.js, E2EE) needs wasm-unsafe-eval.
    "script-src 'self' 'wasm-unsafe-eval'",
    // react-native-web writes its styles into <style> elements at run time.
    "style-src 'self' 'unsafe-inline'",
    ['img-src', "'self'", 'blob:', 'data:', ...images].join(' '),
    "media-src 'self' blob: data:",
    "font-src 'self' data:",
    // blob:/data: are local reads (fetch of an object URL), not a way out.
    ['connect-src', "'self'", 'blob:', 'data:', ...connect].join(' '),
    "worker-src 'self' blob:",
    // The protected media player (xim-e2ee/…/media/player.html) is a frame of the app itself.
    "frame-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/** The player keeps the policy in its own <meta>; the header adds only what a meta cannot. */
const framedDocumentPolicy = "frame-ancestors 'self'"

module.exports = { connectOrigins, contentSecurityPolicy, desktopServers, framedDocumentPolicy }
