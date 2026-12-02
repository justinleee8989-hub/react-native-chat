import init, * as wasm from '/xim-e2ee/v9/modules/xim-e2ee/web/vendor/xim_e2ee.js'
import { createWebMediaReader } from '/xim-e2ee/v9/features/im/infrastructure/e2ee/web/media-range.js'
import { serveMediaReadPort } from '/xim-e2ee/v9/features/im/infrastructure/e2ee/web/media-read-port.js'
let active = true
let closePort
let inFlight = 0
const stats = { reads: 0, authenticated: 0, rejected: 0, cancelled: 0, maxRead: 0 }
const key = crypto.getRandomValues(new Uint8Array(32))
const nonce = crypto.getRandomValues(new Uint8Array(8))
const total = 44 + 44100 * 60 * 2
const plain = new Uint8Array(total)
const view = new DataView(plain.buffer)
const text = (offset, value) => { for (let i = 0; i < value.length; i++) plain[offset + i] = value.charCodeAt(i) }
text(0, 'RIFF'); view.setUint32(4, total - 8, true); text(8, 'WAVEfmt ')
view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
view.setUint32(24, 44100, true); view.setUint32(28, 88200, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
text(36, 'data'); view.setUint32(40, total - 44, true)
for (let i = 0; i < 44100 * 60; i++) view.setInt16(44 + i * 2, Math.round(2000 * Math.sin(2 * Math.PI * 440 * i / 44100)), true)
const close = () => { active = false; closePort?.(); key.fill(0); nonce.fill(0); plain.fill(0) }
let descriptor
self.onmessage = async event => {
  try {
    if (event.data?.type === 'prepare') {
      await init({ module_or_path: '/xim-e2ee/v9/modules/xim-e2ee/web/vendor/xim_e2ee_bg.wasm' })
      const chunks = []
      for (let offset = 0, index = 0; offset < total; offset += 65536, index++)
        chunks.push(wasm.sealAttachmentChunk(BigInt(total), index, plain.slice(offset, Math.min(total, offset + 65536)), key.slice(), nonce, 0))
      const sealed = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
      let cursor = 0
      for (const chunk of chunks) { sealed.set(chunk, cursor); cursor += chunk.length; chunk.fill(0) }
      if (event.data.corrupt) sealed[20] ^= 1
      const id = crypto.randomUUID().replaceAll('-', '')
      const url = new URL('/cipher/' + id, self.location.origin).href
      const response = await fetch(url, { method: 'POST', body: sealed, credentials: 'omit' })
      sealed.fill(0)
      if (response.status !== 201) throw new Error('Fixture upload failed')
      descriptor = { url, kind: 'voice', key: btoa(String.fromCharCode(...key)), noncePrefix: btoa(String.fromCharCode(...nonce)), name: 'Synthetic tone', mime: 'audio/wav', size: total, duration: 60, width: 0, height: 0 }
      self.postMessage({ type: 'ready', size: total, mime: descriptor.mime })
    } else if (event.data?.type === 'connect' && descriptor && event.ports.length === 1) {
      const read = createWebMediaReader(wasm)
      closePort = serveMediaReadPort(event.ports[0], async (start, length, signal) => {
        inFlight++; stats.reads++; self.postMessage({type:'read',start,length}); stats.maxRead = Math.max(stats.maxRead, length)
        try {
          const bytes = new Uint8Array(await read(descriptor, start, length, () => active, signal))
          if (!bytes.every((byte, index) => byte === plain[start + index])) { bytes.fill(0); throw new Error('Fixture range mismatch') }
          stats.authenticated++
          return bytes
        } catch (error) {
          if (signal.aborted || !active) stats.cancelled++
          else { stats.rejected++; self.postMessage({type:'read-rejected',name:error.name,message:error.message}) }
          throw error
        } finally { inFlight-- }
      }, () => active)
    } else if (event.data?.type === 'close') {
      close();
      const end = Date.now() + 5000
      while (inFlight && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 10))
      if (inFlight) throw new Error('Reads did not settle after close')
      self.postMessage({ type: 'closed', ...stats })
    }
  } catch { close(); self.postMessage({ type: 'failed' }) }
}
