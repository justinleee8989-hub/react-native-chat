import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = '/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/react-native-chat/example'
const require = createRequire(import.meta.url)
const { createHandler } = require(path.join(root, 'scripts/serve-e2ee-opfs-qa.cjs'))
const output = await fs.mkdtemp('/private/tmp/xim-e2ee-web-app-')
const profile = path.join(output, 'profile')
await fs.mkdir(profile)
const assets = '/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/web-release-business-final-2'
const files = new Map()
async function inventory(directory) {
  for (const entry of await fs.readdir(directory, {withFileTypes:true})) {
    const file = path.join(directory,entry.name)
    if (entry.isDirectory()) await inventory(file)
    else if (entry.isFile()) files.set('/'+path.relative(assets,file),file)
    else throw new Error('Unexpected export file type')
  }
}
await inventory(assets)
assert.ok(files.has('/index.html'))
let handler
const server = http.createServer((req, res) => {
  if (handler) void handler(req, res)
  else { res.statusCode = 503; res.end('Preparing QA') }
})
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
const port = server.address().port
handler = async (req, res) => {
  const headers = { 'Cache-Control':'no-store', 'Cross-Origin-Opener-Policy':'same-origin', 'Cross-Origin-Embedder-Policy':'require-corp' }
  if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:'+port) {res.writeHead(403);res.end();return}
  let pathname
  try {pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname)} catch {res.writeHead(400);res.end();return}
  const file=files.get(pathname) ?? (!path.extname(pathname) ? files.get('/index.html') : undefined)
  if (!file) {res.writeHead(404);res.end();return}
  const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.ttf':'font/ttf','.woff':'font/woff','.woff2':'font/woff2'}[path.extname(file)] ?? 'application/octet-stream'
  res.writeHead(200,{...headers,'Content-Type':mime});res.end(await fs.readFile(file))
}
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--disable-extensions', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] })
let exited = false
const ended = once(chrome, 'exit').then(() => { exited = true })
let socket
let connection
const pending = new Map()
let nextID = 0
const events = []
const rpc = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextID
  const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)) }, 20000)
  pending.set(id, { resolve, reject, timer })
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
})
try {
  console.log('QA output:', output)
  let active
  for (let attempt = 0; attempt < 100; attempt++) {
    if (exited) throw new Error('Owned QA browser exited before CDP started')
    try { active = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); break } catch {}
    await delay(100)
  }
  if (!active) throw new Error('QA browser CDP did not start')
  socket = new WebSocket('ws://127.0.0.1:' + active[0] + active[1])
  connection = new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
  socket.addEventListener('message', event => {
    const value = JSON.parse(event.data)
    if (value.id) {
      const wait = pending.get(value.id)
      if (!wait) return
      pending.delete(value.id); clearTimeout(wait.timer)
      if (value.error) wait.reject(new Error(value.error.message))
      else wait.resolve(value.result)
    } else if (value.method === 'Runtime.exceptionThrown') {
      const detail = value.params.exceptionDetails
      events.push({ kind: value.method, text: detail.text, url: detail.url, line: detail.lineNumber })
    }
  })
  await connection
  const browser = await rpc('Browser.getVersion')
  await fs.writeFile(path.join(output, 'browser.json'), JSON.stringify(browser, null, 2) + '\n')
  const { targetId } = await rpc('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await rpc('Target.attachToTarget', { targetId, flatten: true })
  const evaluate = async expression => {
    const result = await rpc('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    if (result.exceptionDetails) throw new Error('QA page evaluation failed')
    return result.result.value
  }
  await rpc('Runtime.enable', {}, sessionId)
  await rpc('Page.enable', {}, sessionId)
  await rpc('Page.navigate', { url: 'http://127.0.0.1:' + port + '/' }, sessionId)
  await delay(500)
  let report
  for (let attempt=0;attempt<60;attempt++) {
    report=await evaluate(`({text:document.body.innerText,inputs:document.querySelectorAll('input').length,isolated:crossOriginIsolated,url:location.href})`)
    if (report.inputs>=2) break
    await delay(500)
  }
  const shot=await rpc('Page.captureScreenshot', {format:'png'},sessionId)
  await fs.writeFile(path.join(output,'page.png'),Buffer.from(shot.data,'base64'))
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify({...report,events},null,2)+'\n')
  console.log(JSON.stringify({...report,events}))
  assert.ok(report.inputs>=2 && report.isolated && events.length===0)

} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    try { await rpc('Browser.close') } catch {}
    socket.close()
  }
  for (const value of pending.values()) { clearTimeout(value.timer); value.reject(new Error('Owned browser closing')) }
  pending.clear()
  if (!exited) {
    chrome.kill('SIGTERM')
    await Promise.race([ended, delay(10000)])
    if (!exited) { chrome.kill('SIGKILL'); await ended }
  }
  await new Promise(resolve => server.close(resolve))
  console.log('Owned QA browser and server stopped. Preserved:', output)
}
