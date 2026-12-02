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
const actors = JSON.parse(await fs.readFile(path.join(owned, 'migration-reopen-actors.json')))
assert.equal(settings.project, 'xim-e2ee-qa-20261127')
const output = await fs.mkdtemp(path.join(owned, 'browser-result-'))
const report = { phases: [], success: false, limits: ['Shared product-session integration, not main application UI acceptance'] }
const digest = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex')
report.harness = {
  driverSha256: await digest(new URL(import.meta.url)),
  chatBuildProvenanceSha256: await digest(path.join(owned,'cleanup-build-provenance.json')),
  pageSha256: await digest(path.join(owned, 'qa/entry-migration.js')),
  htmlSha256: await digest(path.join(owned, 'qa/index.html')),
  compiledGraphManifestSha256: await digest(path.join(owned, 'browser-modules/manifest.json')),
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
await inventory(path.join(owned, 'browser-modules'), '/qa-modules/')
for (const name of ['openim.wasm', 'sql-wasm.wasm', 'wasm_exec.js', 'openim-sdk-loader.js']) files.set('/' + name, path.join(source, 'public', name))
files.set('/', path.join(owned, 'qa/index.html'))
files.set('/qa/entry.js', path.join(owned, 'qa/entry-migration.js'))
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
  let alice = await browser('alice')
  const bob = await browser('bob')
  await record('alice-login', () => alice.call('start', connection('alice')))
  await record('bob-login', () => bob.call('start', connection('bob')))
  for (const [name, client] of [['alice', alice], ['bob', bob]]) {
    const status = await record(name + '-enroll', () => client.call('enroll'))
    assert.equal(status.kind, 'enrollment')
    assert.equal(status.enrollment, 'active')
  }
  const markerA = 'XIM synthetic E2EE A ' + randomUUID()
  const markerB = 'XIM synthetic E2EE B ' + randomUUID()
  // Hold only the two first Commit HTTP requests, without changing their
  // bodies or server replies. This proves contention rather than relying on
  // browser timing to make two Promise starts overlap.
  await Promise.all([alice.call('armInitialRace'), bob.call('armInitialRace')])
  const initialSends = Promise.all([
    alice.call('send', actors.bob.session.userID, markerA),
    bob.call('send', actors.alice.session.userID, markerB),
  ])
  let initialFailure
  void initialSends.catch(error => { initialFailure = error })
  let contended = false
  try {
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      if (initialFailure) throw initialFailure
      const states = await Promise.all([alice.call('initialRaceState'), bob.call('initialRaceState')])
      if (states.every(state => state.arrived)) { contended = true; break }
      await delay(50)
    }
    assert.ok(contended, 'Both independent initial Commits must be ready before their HTTP requests are released')
  } finally {
    await Promise.all([alice.call('releaseInitialRace', !contended), bob.call('releaseInitialRace', !contended)])
  }
  const [forward, reply] = await record('simultaneous-initial-direct-sends', () => initialSends)
  report.initialCommitContention = { independentPendingRequests: 2, requestBodiesUnmodified: true, serverResponsesUnmodified: true }
  await record('bob-receive', () => bob.call('expect', forward.messageID, markerA))
  await record('alice-receive', () => alice.call('expect', reply.messageID, markerB))
  const initialWire = await alice.call('wire', forward.messageID)
  await record('bob-repeated-wire-history', () => bob.call('repeatWire', initialWire, actors.alice.session.userID, markerA))
  const group = await record('group-create-and-authorize', () => alice.call('createGroup', actors.bob.session.userID))
  const markerGroup = 'XIM synthetic E2EE group ' + randomUUID()
  const groupMessage = await record('group-send', () => alice.call('send', group.groupID, markerGroup, true))
  await record('group-receive', () => bob.call('expect', groupMessage.messageID, markerGroup))
  await Promise.all([alice.call('armUpdateRace'),bob.call('armUpdateRace')])
  const rotations=Promise.all([alice.call('rotateGroup',group.groupID),bob.call('rotateGroup',group.groupID)])
  let rotationFailure;void rotations.catch(error=>{rotationFailure=error})
  let updatesContended=false
  try {
    const deadline=Date.now()+10000
    while(Date.now()<deadline){
      if(rotationFailure)throw rotationFailure
      const states=await Promise.all([alice.call('updateRaceState'),bob.call('updateRaceState')])
      if(states.every(state=>state.arrived)){assert.equal(states[0].epoch,states[1].epoch);assert.ok(states[0].epoch>0);updatesContended=true;break}
      await delay(50)
    }
    assert.ok(updatesContended,'Both noninitial Commits must be prepared at the same epoch')
  } finally {await Promise.all([alice.call('releaseUpdateRace',!updatesContended),bob.call('releaseUpdateRace',!updatesContended)])}
  await record('concurrent-group-rotations',()=>rotations)
  const contention=await Promise.all([alice.call('finishUpdateRace'),bob.call('finishUpdateRace')])
  assert.deepEqual(contention.map(item=>item.replies[0].code).sort((a,b)=>a-b),[0,20207])
  report.noninitialCommitContention={clients:contention,requestBodiesUnmodified:true,serverResponsesUnmodified:true}
  const afterRace=await record('group-message-after-epoch-contention',()=>alice.call('send',group.groupID,markerGroup,true))
  await record('group-receive-after-epoch-contention',()=>bob.call('expect',afterRace.messageID,markerGroup))
  const before = await record('group-members-before-removal', () => alice.call('groupSnapshot', group.groupID))
  assert.ok(before.members.some(member => member.startsWith(actors.bob.session.userID + ':')))
  await record('group-remove-bob', () => alice.call('removeMember', group.groupID, actors.bob.session.userID))
  const markerAfterRemoval = 'XIM synthetic after removal ' + randomUUID()
  const afterRemoval = await record('group-send-after-removal', () => alice.call('send', group.groupID, markerAfterRemoval, true))
  const after = await record('group-members-after-removal', () => alice.call('groupSnapshot', group.groupID))
  assert.ok(after.epoch > before.epoch && !after.members.some(member => member.startsWith(actors.bob.session.userID + ':')))
  const ciphertext = await alice.call('wire', afterRemoval.messageID)
  await record('removed-bob-rejects-later-wire', () => bob.call('rejectRemovedMessage', ciphertext))
  const stillConnected = await record('bob-direct-message-after-group-removal', () => bob.call('send', actors.alice.session.userID, markerB))
  await record('alice-receives-after-group-removal', () => alice.call('expect', stillConnected.messageID, markerB))
  await record('arm-accepted-commit-response-loss',()=>alice.call('armAcceptedCommitLoss'))
  await record('reinvite-removed-member',()=>alice.call('inviteAgain',group.groupID,actors.bob.session.userID))
  await record('resume-exact-pending-admission',()=>alice.call('resumeAdmission',group.groupID,actors.bob.session.userID))
  const markerRejoined='XIM synthetic after rejoin '+randomUUID()
  const rejoinedMessage=await record('group-send-after-rejoin',()=>alice.call('send',group.groupID,markerRejoined,true))
  await record('inspect-rejoin-projection',async()=>bob.call('inspectRejoin',await alice.call('wire',rejoinedMessage.messageID)))
  await record('rejoined-bob-receives-current-message',()=>bob.call('expect',rejoinedMessage.messageID,markerRejoined))
  report.acceptedCommitLoss=await record('verify-exact-commit-retry',()=>alice.call('finishCommitLoss'))
  await record('rejoined-bob-cannot-decrypt-absence',()=>bob.call('rejectRemovedMessage',ciphertext))
  await record('rejoined-bob-retains-old-local-history',()=>bob.call('history',group.groupID,groupMessage.messageID,markerGroup,true))
  const rejoined=await record('group-members-after-rejoin',()=>alice.call('groupSnapshot',group.groupID))
  assert.ok(rejoined.epoch>after.epoch&&rejoined.members.some(m=>m.startsWith(actors.bob.session.userID+':')))
  await record('alice-chat-owned-backup', () => alice.call('backup', [markerA, markerB, markerGroup, markerAfterRemoval, markerRejoined]))
  const migrationStarted=performance.now()
  report.rotationBeforeMigration=await record('rotate-account-with-existing-cloud-backup',()=>alice.call('rotateAccount'))
  assert.equal(report.rotationBeforeMigration.version,2)
  assert.deepEqual(report.rotationBeforeMigration.retainedVersions,[1,2])
  await record('close-browser-after-rotation-before-migration',async()=>{await alice.stop();return {productCloseNotCalled:true}})
  alice=await browser('alice')
  await record('reopen-after-rotation',()=>alice.call('start',connection('alice')))
  const recoveredBefore=await record('retained-history-keys-after-reopen',()=>alice.call('migrationState'))
  assert.equal(recoveredBefore.version,2)
  assert.deepEqual(recoveredBefore.retainedVersions,[1,2])
  const during=await record('send-while-old-backup-awaits-migration',()=>bob.call('send',actors.alice.session.userID,markerB))
  await record('receive-while-old-backup-awaits-migration',()=>alice.call('expect',during.messageID,markerB))
  const migration=[]
  let reopenedDuringCleanup=false
  for(let attempt=0;attempt<60;attempt++) {
    const step=await record('bounded-cloud-migration-'+attempt,()=>alice.call('migrateStep'))
    migration.push(step)
    if(step.phase==='complete')break
    const pending=await alice.call('migrationState')
    assert.ok(pending.retainedVersions.includes(1),'Old key retired before migration completion')
    if(!reopenedDuringCleanup){
      await record('close-browser-during-incomplete-migration',async()=>{await alice.stop();return {productCloseNotCalled:true,phase:step.phase,cleanupPending:pending.cleanupPending}})
      alice=await browser('alice')
      await record('reopen-incomplete-migration',()=>alice.call('start',connection('alice')))
      await record('history-readable-before-migration-resumes',()=>alice.call('history',actors.bob.session.userID,reply.messageID,markerB))
      reopenedDuringCleanup=true
    }
    await delay(1000)
  }
  assert.equal(migration.at(-1)?.phase,'complete','Cloud migration never completed')
  report.migration={elapsedMs:performance.now()-migrationStarted,steps:migration,final:await alice.call('migrationState')}
  assert.ok(reopenedDuringCleanup,'No incomplete migration checkpoint was exercised')
  report.limits.push('Browser process reopen with durable OPFS, not abrupt physical power loss; no performance threshold claimed')
  assert.equal(report.migration.final.version,2)
  assert.equal(report.migration.final.historyFloor,2)
  assert.equal(report.migration.final.cleanupPending,false)
  assert.deepEqual(report.migration.final.retainedVersions,[2])
  await record('local-history-after-old-backup-key-retirement',()=>alice.call('history',actors.bob.session.userID,reply.messageID,markerB))
  const afterRotation=await record('send-after-account-rotation-and-migration',()=>alice.call('send',actors.bob.session.userID,markerA))
  await record('peer-decrypts-after-account-rotation-and-migration',()=>bob.call('expect',afterRotation.messageID,markerA))
  await alice.screenshot('alice-connected')
  await bob.screenshot('bob-connected')
  assert.equal(alice.exceptions.length + bob.exceptions.length, 0, 'Unexpected browser exceptions')
  await record('alice-close', () => alice.call('close'))
  await alice.stop()
  alice = await browser('alice')
  await record('alice-reopen', () => alice.call('start', connection('alice')))
  await record('alice-history-after-reopen', () => alice.call('history', actors.bob.session.userID, reply.messageID, markerB))
  await record('alice-final-close', () => alice.call('close'))
  await record('bob-close', () => bob.call('close'))
  assert.equal(alice.exceptions.length + bob.exceptions.length, 0, 'Unexpected browser exceptions')
  await alice.stop()
  await bob.stop()
  await record('closed-profile-marker-scan', () => inspectClosedProfiles([markerA, markerB, markerGroup, markerAfterRemoval, markerRejoined]))
  report.limits.push('Profile scan checks literal UTF-8 synthetic markers only; it is not a complete storage or cryptographic audit')
  report.success = true
} catch (error) {
  // Only this driver's fixed operation names/errors may reach the persisted report.
  report.failure = String(error.message).slice(0, 200)
  report.failureLocations=String(error.stack).split('\n').filter(line=>line.includes('file:///private/tmp/xim-e2ee-business-migration-reopen.mjs')).map(line=>line.trim())
  process.exitCode = 1
} finally {
  for (const client of [...ownedBrowsers]) await client.stop()
  await new Promise(resolve => server.close(resolve))
  report.ownedBrowsersStopped = true
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log('QA result:', JSON.stringify({ success: report.success, phase: report.currentPhase, output }))
}
