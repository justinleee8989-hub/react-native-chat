const token = location.hash.slice(1)
const base = new URL('./', location.href)
let active = true
let connected = false
let control
let heartbeat
const stop = () => {
  active = false
  clearInterval(heartbeat)
  control?.postMessage({ type: 'xim:media:release', token })
  document.getElementById('content').replaceChildren()
}
function renderMedia (mime, uri) {
  const element = document.createElement(mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : 'img')
  if (element instanceof HTMLMediaElement) {
    element.controls = true
    element.preload = 'metadata'
    if (element instanceof HTMLVideoElement) element.playsInline = true
  }
  element.addEventListener('error', () => { stop(); parent.postMessage({ type: 'xim:media:failed', token }, location.origin) }, { once: true })
  parent.postMessage({ type: 'xim:media:playing', token }, location.origin)
  element.src = uri
  document.getElementById('content').replaceChildren(element)
  // A voice note is played by the chat's own button: its frame is hidden, so it starts as it loads,
  // says when it plays, stops and ends, and plays or pauses when the chat asks.
  if (element instanceof HTMLAudioElement) {
    audio = element
    const state = () => parent.postMessage({ type: 'xim:media:state', token, playing: !element.paused && !element.ended }, location.origin)
    for (const name of ['playing', 'pause', 'ended'])
      element.addEventListener(name, state)
    // Not allowed to start by itself: it says it is stopped, and the chat's button plays it.
    element.play().catch(state)
  }
}
let audio
window.addEventListener('message', event => {
  if (!active || !audio || event.source !== parent || event.origin !== location.origin
    || event.data?.type !== 'xim:media:control' || event.data.token !== token)
    return
  if (event.data.play)
    audio.play().catch(() => parent.postMessage({ type: 'xim:media:state', token, playing: false }, location.origin))
  else
    audio.pause()
})
window.addEventListener('pagehide', stop, { once: true })
window.addEventListener('message', async event => {
  if (!active || connected || event.source !== parent || event.origin !== location.origin
    || !['xim:media:connect', 'xim:media:desktop'].includes(event.data?.type) || event.data.token !== token)
    return
  connected = true
  const port = event.ports[0]
  try {
    const { mime, size } = event.data
    if (!Number.isSafeInteger(size) || size < 1 || typeof mime !== 'string' || mime.length > 128)
      throw new Error('Invalid media')
    if (event.data.type === 'xim:media:desktop') {
      if (location.protocol !== 'app:' || location.hostname !== 'xim' || event.ports.length !== 0 || !/^app:\/\/xim\/__xim_e2ee_media\/[a-f0-9]{64}$/.test(event.data.uri))
        throw new Error('Invalid desktop media capability')
      renderMedia(mime, event.data.uri)
      return
    }
    if (event.ports.length !== 1 || !('serviceWorker' in navigator))
      throw new Error('Media worker unavailable')
    const registration = await navigator.serviceWorker.register(new URL('./service-worker.js', base), { scope: base.href, type: 'module', updateViaCache: 'none' })
    const expected = new URL('./service-worker.js', base).href
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { cleanup(); reject(new Error('Media worker unavailable')) }, 15000)
      const cleanup = () => { clearTimeout(timeout); navigator.serviceWorker.removeEventListener('controllerchange', check) }
      const check = () => {
        if (navigator.serviceWorker.controller?.scriptURL === expected) { cleanup(); resolve() }
      }
      navigator.serviceWorker.addEventListener('controllerchange', check)
      check()
    })
    if (!active || registration.scope !== base.href)
      throw new Error('Media player is inactive')
    control = navigator.serviceWorker.controller
    if (control?.scriptURL !== expected)
      throw new Error('Unexpected media worker')
    const acknowledgement = new MessageChannel()
    const ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { acknowledgement.port1.close(); reject(new Error('Media registration failed')) }, 10000)
      acknowledgement.port1.onmessage = event => {
        clearTimeout(timeout)
        acknowledgement.port1.close()
        if (event.data?.type === 'xim:media:registered' && event.data.token === token) resolve()
        else reject(new Error('Media registration failed'))
      }
    })
    control.postMessage({ type: 'xim:media:register', token, mime, size }, [port, acknowledgement.port2])
    await ready
    if (!active)
      return
    renderMedia(mime, new URL('./bytes/' + token, base).href)
    heartbeat = setInterval(() => {
      if (active && document.visibilityState === 'visible') control?.postMessage({ type: 'xim:media:retain', token })
    }, 30000)
  } catch {
    port?.close()
    stop()
    parent.postMessage({ type: 'xim:media:failed', token }, location.origin)
  }
})
if (/^[a-f0-9]{32}$/.test(token) && parent !== window && globalThis.isSecureContext)
  parent.postMessage({ type: 'xim:media:ready', token }, location.origin)
else
  stop()
