import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

process.umask(0o077)
const owned = '/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack'
const source = '/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/react-native-chat/example'
const settings = JSON.parse(await fs.readFile(path.join(owned, 'endpoints.json')))
const actors = JSON.parse(await fs.readFile(path.join(owned, 'retention-actors.json')))
assert.equal(settings.project, 'xim-e2ee-qa-20261127')
const output = await fs.mkdtemp(path.join(owned, 'browser-result-'))
const report = { phases: [], success: false, limits: ['Shared product-session integration, not main application UI acceptance'] }
const digest = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex')
report.harness = {
  driverSha256: await digest(new URL(import.meta.url)),
  pageSha256: await digest(path.join(owned, 'qa/entry-retention.js')),
  htmlSha256: await digest(path.join(owned, 'qa/index.html')),
  compiledGraphManifestSha256: await digest(path.join(owned, 'browser-modules-worker-admission-1/manifest.json')),
  sdkLoaderSha256: await digest(path.join(source, 'public/openim-sdk-loader.js')),
}

const files = new Map()
async function inventory(directory, prefix) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) await inventory(file, prefix + entry.name + '/')
    else if (entry.isFile()) files.set(prefix + entry.name, file)
    else throw new Error('Unexpected QA asset type')
  }
}
await inventory(path.join(source, 'public/xim-e2ee/v9'), '/xim-e2ee/v9/')
await inventory(path.join(source, 'public/openim-sdk'), '/openim-sdk/')
await inventory(path.join(owned, 'browser-modules-worker-admission-1'), '/qa-modules/')
for (const name of ['openim.wasm', 'sql-wasm.wasm', 'wasm_exec.js', 'openim-sdk-loader.js']) files.set('/' + name, path.join(source, 'public', name))
files.set('/', path.join(owned, 'qa/index.html'))
files.set('/qa/entry.js', path.join(owned, 'qa/entry-retention.js'))
let port
const server = http.createServer(async (req, res) => {
  try {
    if (req.headers.host !== '127.0.0.1:' + port) { res.writeHead(403); res.end(); return }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return }
    const url = new URL(req.url, 'http://127.0.0.1:' + port)
    const file = files.get(decodeURIComponent(url.pathname))
    if (!file) { res.writeHead(404); res.end(); return }
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }[path.extname(file)] ?? 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' })
    res.end(req.method === 'HEAD' ? undefined : await fs.readFile(file))
  } catch { res.destroy() }
})
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
port = server.address().port
const origin = 'http://127.0.0.1:' + port
const ownedBrowsers = new Set()
async function inspectClosedProfiles(markers) {
  const needles = markers.map(value => Buffer.from(value, 'utf8'))
  const overlap = Math.max(...needles.map(value => value.length)) - 1
  const result = { files: 0, bytes: 0, skippedSpecialEntries: 0, literalPlaintextMatches: 0 }
  async function inspect(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) { await inspect(file); continue }
      if (!entry.isFile()) { result.skippedSpecialEntries++; continue }
      const handle = await fs.open(file, 'r')
      let retained = Buffer.alloc(0)
      const chunk = Buffer.alloc(1024 * 1024)
      try {
        for (;;) {
          const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
          if (!bytesRead) break
          const window = Buffer.concat([retained, chunk.subarray(0, bytesRead)])
          if (needles.some(needle => window.includes(needle))) result.literalPlaintextMatches++
          retained = Buffer.from(window.subarray(Math.max(0, window.length - overlap)))
          result.bytes += bytesRead
        }
        result.files++
      } finally { await handle.close() }
    }
  }
  for (const name of ['alice', 'bob']) await inspect(path.join(output, name + '-profile'))
  assert.equal(result.literalPlaintextMatches, 0, 'Synthetic plaintext marker found in a closed browser profile')
  assert.ok(result.files > 0 && result.bytes > 0, 'No persisted browser files were inspected')
  return result
}
async function browser(name) {
  const profile = path.join(output, name + '-profile')
  await fs.mkdir(profile, { recursive: true })
  // A stale discovery file must never reconnect this run to a prior process.
  await fs.rm(path.join(profile, 'DevToolsActivePort'), { force: true })
  const child = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-extensions',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] })
  let exited = false
  const ended = once(child, 'exit').then(() => { exited = true })
  let socket
  let next = 0
  const pending = new Map()
  const exceptions = []
  const rpc = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('QA protocol timeout: ' + method)) }, method === 'Runtime.evaluate' ? 180000 : 20000)
    pending.set(id, { resolve, reject, timer })
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  const owner = {
    async stop() {
      if (socket?.readyState === WebSocket.OPEN) {
        try { await rpc('Browser.close') } catch {}
        socket.close()
      }
      for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('Owned QA browser closing')) }
      pending.clear()
      if (!exited) {
        child.kill('SIGTERM')
        await Promise.race([ended, delay(10000)])
        if (!exited) { child.kill('SIGKILL'); await ended }
      }
      ownedBrowsers.delete(owner)
    },
  }
  ownedBrowsers.add(owner)
  let active
  for (let attempt = 0; attempt < 150; attempt++) {
    if (exited) throw new Error('Owned QA browser exited')
    try { active = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); if (/^[0-9]+$/.test(active[0]) && active[1]?.startsWith('/devtools/browser/')) break; active=undefined } catch {}
    await delay(100)
  }
  assert.ok(active, 'Owned QA browser did not expose CDP')
  socket = new WebSocket('ws://127.0.0.1:' + active[0] + active[1])
  socket.addEventListener('message', event => {
    const value = JSON.parse(event.data)
    if (value.id) {
      const item = pending.get(value.id)
      if (!item) return
      pending.delete(value.id); clearTimeout(item.timer)
      if (value.error) item.reject(new Error('QA protocol error: ' + value.error.code))
      else item.resolve(value.result)
    } else if (value.method === 'Runtime.exceptionThrown') {
      const detail = value.params.exceptionDetails
      // Do not persist exception descriptions, console arguments, tokens, or message bodies.
      exceptions.push({ line: detail.lineNumber, column: detail.columnNumber, kind: 'uncaught' })
    }
  })
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', () => reject(new Error('QA protocol connection failed')), { once: true }) })
  const { targetId } = await rpc('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await rpc('Target.attachToTarget', { targetId, flatten: true })
  const evaluate = async expression => {
    const result = await rpc('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    if (result.exceptionDetails) throw new Error('QA page evaluation rejected')
    return result.result.value
  }
  await rpc('Runtime.enable', {}, sessionId)
  await rpc('Page.enable', {}, sessionId)
  await rpc('Page.navigate', { url: origin }, sessionId)
  // Navigation can replace the about:blank execution context after its CDP reply.
  // Retry only this read-only readiness query, never a business operation.
  let initialized = false
  const deadline = Date.now() + 20000
  while (!initialized && Date.now() < deadline) {
    try { initialized = await evaluate('!!globalThis.businessQA') } catch {}
    if (!initialized) await delay(100)
  }
  assert.ok(initialized, 'QA modules did not initialize')
  owner.call = async (method, ...args) => {
    assert.match(method, /^[a-zA-Z]+$/)
    const result = await evaluate(`businessQA[${JSON.stringify(method)}](...${JSON.stringify(args)}).then(value=>({ok:true,value}),error=>({ok:false,type:['Error','TypeError','RangeError','WebEngineError','AbortError'].includes(error?.name)?error.name:'Error',code:Number.isInteger(error?.code)&&error.code>=0&&error.code<=0xffffffff?error.code:undefined,stage:globalThis.businessQAStage,stack:typeof error?.stack==='string'?error.stack.split('\\n').slice(1,8).filter(line=>line.trim().startsWith('at ')).map(line=>line.slice(0,300)):[],tag:['Storage','Identity','Group','GroupRetired','GroupRejoining','GroupStateCorrupt','KeyPackage','Welcome','Message','MessageRejected'].includes(error?.tag)?error.tag:undefined}))`)
    if (!result?.ok) { await fs.writeFile(path.join(output, 'failure-context.json'), JSON.stringify({method,stage:result?.stage,stack:result?.stack,code:result?.code,tag:result?.tag},null,2)+'\n'); throw new Error('QA operation rejected: ' + method + ' (' + result?.type + ', code=' + (result?.code ?? 'none') + ', tag=' + (result?.tag ?? 'none') + ')') }
    return result.value
  }
  owner.exceptions = exceptions
  owner.screenshot = async label => {
    const shot = await rpc('Page.captureScreenshot', { format: 'png' }, sessionId)
    await fs.writeFile(path.join(output, label + '.png'), Buffer.from(shot.data, 'base64'))
  }
  return owner
}
function connection(name) {
  return { session: actors[name].session, chatURL: 'http://127.0.0.1:' + settings.ports.chat, apiURL: 'http://127.0.0.1:' + settings.ports.im_api, wsURL: 'ws://127.0.0.1:' + settings.ports.gateway }
}
async function record(phase, work) {
  report.currentPhase = phase
  console.log('QA phase:', phase)
  const value = await work()
  report.phases.push({ phase, value })
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  return value
}
try {
  let alice=await browser('alice');let bob=await browser('bob')
  await record('alice-login',()=>alice.call('start',connection('alice')))
  await record('bob-login',()=>bob.call('start',connection('bob')))
  for(const [name,client] of [['alice',alice],['bob',bob]]){
    const state=await record(name+'-enroll',()=>client.call('enroll'));assert.equal(state.enrollment,'active')
  }
  const markers=['XIM retention backed '+randomUUID(),'XIM retention missing '+randomUUID()]
  await fs.writeFile(path.join(output,'synthetic-markers.private.json'),JSON.stringify(markers))
  const backed=await record('send-message-before-backup',()=>alice.call('send',actors.bob.session.userID,markers[0]))
  await record('peer-receives-backed-message',()=>bob.call('expect',backed.messageID,markers[0]))
  await record('upload-chat-owned-encrypted-backup',()=>alice.call('backup',markers))
  const missing=await record('send-message-after-last-backup',()=>alice.call('send',actors.bob.session.userID,markers[1]))
  await record('peer-receives-unbacked-message',()=>bob.call('expect',missing.messageID,markers[1]))
  const recovery=await alice.call('recoveryForQA')
  assert.ok(recovery.length>0)
  await record('close-original-alice-before-expiry',()=>alice.call('close'));await alice.stop()
  await record('close-original-bob-before-expiry',()=>bob.call('close'));await bob.stop()
  const credentials=JSON.parse(await fs.readFile(path.join(owned,'credentials.json')))
  async function post(route,body,token){const res=await fetch('http://127.0.0.1:'+settings.ports.im_api+route,{method:'POST',headers:{'Content-Type':'application/json',operationID:'owned-retention-'+randomUUID(),...(token?{token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const value=await res.json();assert.equal(value.errCode,0,'Owned retention endpoint failed: '+route);return value.data}
  const token=(await post('/auth/get_admin_token',{secret:credentials.openim,userID:'imAdmin'})).token
  assert.equal(backed.conversationID,missing.conversationID);assert.equal(backed.conversationID,'si_'+[actors.alice.session.userID,actors.bob.session.userID].sort().join('_'))
  const pull=()=>post('/msg/pull_msg_by_seq',{userID:actors.alice.session.userID,seqRanges:[{conversationID:backed.conversationID,begin:1,end:32,num:32}]},token)
  const before=(await pull()).msgs?.[backed.conversationID]?.Msgs??[]
  const targets=before.filter(row=>[backed.messageID,missing.messageID].includes(row.clientMsgID))
  assert.equal(targets.length,2);assert.ok(targets.every(row=>row.contentType===110&&Number(row.seq)>0));assert.equal(new Set(targets.map(row=>row.seq)).size,2)
  // Retention simulation is restricted to the exact two newly created synthetic
  // messages in this dedicated owned conversation. Other evidence is retained.
  await record('expire-exact-two-owned-server-messages',async()=>{await post('/msg/delete_msg_phsical_by_seq',{conversationID:backed.conversationID,seqs:targets.map(row=>row.seq)},token);return{messages:2,exactSequenceScope:true}})
  const remaining=(await pull()).msgs?.[backed.conversationID]?.Msgs??[]
  assert.ok(!remaining.some(row=>[backed.messageID,missing.messageID].includes(row.clientMsgID)&&row.contentType===110&&row.content))
  report.serverPayloadsNoLongerAvailable=true
  let restored=await browser('recovered')
  await record('fresh-profile-same-account-login',()=>restored.call('start',connection('alice')))
  await record('fresh-profile-restore-account-identity',()=>restored.call('restoreForQA',recovery));recovery.fill(0)
  for(const [message,text] of [[backed,markers[0]],[missing,markers[1]]])await record('absent-before-cloud-import-'+message.messageID.slice(0,6),()=>restored.call('localPresence',actors.bob.session.userID,message.messageID,text,false))
  await record('restore-real-chat-minio-history',()=>restored.call('restoreBackups'))
  await record('backed-history-restored-with-original-id',()=>restored.call('localPresence',actors.bob.session.userID,backed.messageID,markers[0],true))
  await record('unbacked-expired-message-not-fabricated',()=>restored.call('localPresence',actors.bob.session.userID,missing.messageID,markers[1],false))
  await record('close-restored-profile',()=>restored.call('close'));await restored.stop()
  restored=await browser('recovered');await record('reopen-restored-profile',()=>restored.call('start',connection('alice')))
  await record('restored-history-survives-reopen',()=>restored.call('localPresence',actors.bob.session.userID,backed.messageID,markers[0],true))
  await record('unbacked-expired-message-still-absent',()=>restored.call('localPresence',actors.bob.session.userID,missing.messageID,markers[1],false))
  await record('final-close',()=>restored.call('close'));await restored.stop()
  report.success=true
} catch (error) {
  // Only this driver's fixed operation names/errors may reach the persisted report.
  report.failure = String(error.message).slice(0, 200)
  process.exitCode = 1
} finally {
  for (const client of [...ownedBrowsers]) await client.stop()
  await new Promise(resolve => server.close(resolve))
  report.ownedBrowsersStopped = true
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log('QA result:', JSON.stringify({ success: report.success, phase: report.currentPhase, output }))
}
