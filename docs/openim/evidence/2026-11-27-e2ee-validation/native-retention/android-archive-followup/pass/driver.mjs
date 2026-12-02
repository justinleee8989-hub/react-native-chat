import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { openUI } from './xim-e2ee-ui-browser.mjs'

process.umask(0o077)
const base = '/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127'
const owned = path.join(base, 'business-stack')
const settings = JSON.parse(await fs.readFile(path.join(owned, 'endpoints.json')))
const actor = JSON.parse(await fs.readFile(path.join(owned, 'android-archive-actor.json')))
const build = JSON.parse(await fs.readFile(path.join(base, 'protected-ui-build-8.json')))
assert.equal(actor.pending, false)
assert.equal(build.serviceProject, settings.project)
assert.equal(build.releaseE2EEActivationChanged, false)
const output = await fs.mkdtemp(path.join(owned, 'android-ui-result-'))
const report = { success: false, phases: [], loginPlatforms: [], unexpectedNetworkOrigins: [], limits: ['Development-only actual Web/Android emulator UI; not a Release activation or physical-device acceptance', 'Network origin assertions observe Web requests only; Android uses compiled loopback endpoints with owned adb reverse; no packet capture'] }
const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex')
report.harness = {
  driver: await hash(new URL(import.meta.url)),
  browser: await hash('/private/tmp/xim-e2ee-ui-browser.mjs'),
  desktopEntry: await hash('/private/tmp/xim-e2ee-ui-desktop-entry.cjs'),
  buildManifest: await hash(path.join(base, 'protected-ui-build-8.json')),
}
const phase = name => { report.phases.push(name); console.log('Main UI phase:', name) }
const files = new Map()
async function inventory(directory) {
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name)
    if (item.isDirectory()) await inventory(file)
    else if (item.isFile()) files.set('/' + path.relative(build.web, file), file)
    else throw new Error('Unexpected main UI asset type')
  }
}
await inventory(build.web)
assert.ok(files.has('/index.html'))
let port
const controlToken = randomBytes(32).toString('hex')
const native = { phases: [], paired: false, revoked: false }
const server = http.createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/__native/')) {
      if (req.method !== 'POST' || req.headers.authorization !== 'Bearer ' + controlToken) { res.writeHead(403); res.end(); return }
      let data = ''; for await (const part of req) { data += part; if (data.length > 524288) throw new Error('Oversized native control request') }
      const body = JSON.parse(data)
      const event = req.url.slice('/__native/'.length)
      let result = {}
      if (event === 'configuration') result = {email:actor.email,password:actor.password}
      else if (event === 'phase') { native.phases.push(body.name); console.log('Native observed phase:',body.name) }
      else if (event === 'pairing') native.payload = body.payload
      else if (event === 'input-observation') { native.input = {...native.input,...body}; console.log('Native input observation:',JSON.stringify(body)) }
      else if (event === 'accessibility') await fs.writeFile(path.join(output,'native-after-login-tree.private.txt'),body.tree,{flag:'wx',mode:0o600})
      else if (event === 'recovery') result=native.allowRecovery?{ready:true,code:recoveryCode}:{ready:false}
      else if (event === 'archive-complete') native.archiveComplete=true
      else if (event === 'paired') native.paired = true
      else if (event === 'revoked') native.revoked = true
      else { res.writeHead(404); res.end(); return }
      res.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'}); res.end(JSON.stringify(result)); return
    }
    if (req.headers.host !== '127.0.0.1:' + port || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(403); res.end(); return }
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    const file = files.get(pathname) ?? (!path.extname(pathname) ? files.get('/index.html') : undefined)
    if (!file) { res.writeHead(404); res.end(); return }
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2' }[path.extname(file)] ?? 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' })
    res.end(req.method === 'HEAD' ? undefined : await fs.readFile(file))
  } catch { res.destroy() }
})
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
port = server.address().port
const origin = 'http://127.0.0.1:' + port
const live = new Set()
const pages = []
let accountMutations = 0
const requests = request => {
  const url = new URL(request.url)
  if (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) {
    if (url.hostname !== '127.0.0.1' || ![port, ...Object.values(settings.ports)].includes(Number(url.port)))
      report.unexpectedNetworkOrigins.push(url.origin)
    if (url.origin === 'http://127.0.0.1:' + settings.ports.chat && url.pathname === '/account/login') {
      try { report.loginPlatforms.push(JSON.parse(request.postData).platform) } catch {}
    }
    if (url.origin === 'http://127.0.0.1:' + settings.ports.chat && request.method === 'POST'
      && ['/e2ee/device/register', '/e2ee/account/set', '/e2ee/account/rekey', '/e2ee/account/reset'].includes(url.pathname))
      accountMutations++
  }
}
const start = async (name, desktop = false) => {
  const page = await openUI({ profile: path.join(output, name + '-profile'), desktop, onRequest: requests })
  live.add(page)
  pages.push({ name, page })
  if (!desktop) await page.navigate(origin + '/')
  return page
}
const labels = {
  email: ['Email', '邮箱账号'], password: ['Password', '密码'], login: ['Sign in', '登录'],
  title: ['End-to-end encryption', '端到端加密'], setup: ['Set up encryption on this device', '设置此设备的加密身份'],
  create: ['Generate recovery code', '生成恢复码'], saved: ['Code saved, register device', '已保存，登记设备'],
  ready: ['This device is registered for end-to-end encryption.', '此设备已登记，可用于端到端加密。'],
  receive: ['Authorize with another device', '通过另一台设备授权'], approve: ['Authorize this device', '授权此设备'],
  payload: ['New device pairing payload', '新设备授权码'], inspect: ['Verify the target device', '核对目标设备'],
  pairDone: ['Authorization sent or received. Check the new device to confirm registration completed.', '授权已发送或接收，请在新设备上确认登记完成。'],
  refresh: ['Refresh devices', '刷新设备列表'], revoke: ['Revoke device', '撤销设备'],
  code: ['Recovery code', '恢复码'], rotate: ['Update encryption keys', '更新加密密钥'],
  restore: ['Restore with recovery code', '使用恢复码恢复'],
}
const unexpectedAlerts = "Array.from(document.querySelectorAll('[role=\"alert\"]')).filter(element => !" + JSON.stringify(["仍有旧设备或恢复码时，请优先扫码或使用恢复码恢复。重置会更换账号密钥、使所有旧设备失效，并永久失去旧云端加密备份的恢复能力。请先保存新恢复码，再确认重置。", "Use device pairing or your recovery code first if available. Resetting replaces your account keys, invalidates every old device and permanently removes recovery access to old encrypted cloud backups. Save the new recovery code before confirming."]) + ".includes(element.innerText.trim()))"
async function login(page) {
  await page.field(labels.email, actor.email)
  await page.field(labels.password, actor.password)
  await page.button(labels.login, 'sign in')
  await page.wait("location.pathname.includes('chats') && !document.querySelector('input[type=\"password\"]')", 'signed-in main page')
  assert.equal(await page.evaluate('crossOriginIsolated && isSecureContext'), true)
}
async function settingsPage(page, desktop = false) {
  await page.navigate((desktop ? 'app://xim' : origin) + '/chats/settings?section=security')
  await page.button(labels.title, 'security settings encryption entry')
  await page.wait("location.pathname.endsWith('/encryption')", 'encryption settings route')
}
const deviceIDs = page => page.evaluate("Array.from(new Set(document.body.innerText.match(/xd_[a-f0-9]{32}/g) || []))")
const archiveEntries = (page, scope) => page.evaluate(`(async () => {
  const root = await navigator.storage.getDirectory();
  const selected = await root.getDirectoryHandle(${JSON.stringify('xim-e2ee-' + scope)}, {create:false});
  const names = [];
  async function walk(directory, prefix) {
    for await (const [name, item] of directory.entries()) {
      if (item.kind === 'directory') await walk(item, prefix + name + '/');
      else names.push(prefix + name);
    }
  }
  await walk(selected, '');
  return names.sort();
})()`)
let recoveryCode = ''
let runner, runnerExit, runnerDone
const nativeOutput = path.join(output, 'android')
const waitNative = async (predicate, description, milliseconds = 120000) => {
  const deadline = Date.now() + milliseconds
  while (!predicate()) {
    assert.equal(runnerExit, undefined, 'Native UI runner ended before ' + description)
    assert.ok(Date.now() < deadline, 'Timed out waiting for ' + description)
    await delay(250)
  }
}
let beforeArchive
let expectedDatabase
async function nativeArchive() {
  const {path: container} = JSON.parse(await fs.readFile(path.join(nativeOutput, 'container.private.json')))
  const folder = path.join(container, 'Documents', 'xim-e2ee')
  const names = (await fs.readdir(folder)).filter(name => name.endsWith('.db'))
  assert.ok(names.includes(expectedDatabase), 'Paired native device database is absent')
  const handle = await fs.open(path.join(folder,expectedDatabase),'r')
  try { const header = Buffer.alloc(16); await handle.read(header,0,16,0); assert.notEqual(header.toString('utf8'),'SQLite format 3\u0000','Native database has a plaintext SQLite header') } finally { await handle.close() }
  return names.sort()
}
try {
  phase('web-main-login-and-enrollment')
  const web = await start('web')
  await login(web)
  await settingsPage(web)
  await web.button(labels.setup, 'explicit local setup')
  await web.button(labels.create, 'generate recovery code')
  await web.wait(web.text(labels.saved), 'recovery code acknowledgement')
  recoveryCode = await web.evaluate("(document.body.innerText.match(/\\b[A-Z2-7]{4}(?:-[A-Z2-7]{4}){7}\\b/g) || [])[0]")
  assert.match(recoveryCode, /^[A-Z2-7]{4}(?:-[A-Z2-7]{4}){7}$/)
  await web.button(labels.saved, 'register after saving code')
  await web.wait(web.text(labels.ready), 'browser enrollment active')
  phase('native-main-login-and-pairing')
  const stream = await fs.open(path.join(output, 'runner.private.log'), 'wx', 0o600)
  runner = spawn('python3', ['/private/tmp/xim-e2ee-android-archive-runner-3.py'], {env:{...process.env,XIM_QA_NATIVE_OUTPUT:nativeOutput,XIM_QA_CONTROL_URL:origin,XIM_QA_CONTROL_TOKEN:controlToken},stdio:['ignore',stream.fd,stream.fd]})
  runnerDone = new Promise(resolve => runner.once('exit', (code,signal) => {runnerExit={code,signal};resolve()}))
  await stream.close()
  await waitNative(()=>native.payload, 'native pairing payload', 540000)
  const payload = native.payload
  assert.ok(typeof payload === 'string' && payload.length < 4096)
  const target = JSON.parse(payload.slice('xim-pair:v1:'.length)).request
  assert.equal(target.user, actor.userID)
  assert.equal(target.server, 'http://127.0.0.1:' + settings.ports.chat)
  await web.button(labels.approve, 'open pairing approval')
  await web.field(labels.payload, payload)
  await web.button(labels.inspect, 'inspect actual Android target')
  await web.wait('document.body.innerText.includes(' + JSON.stringify(target.device) + ')', 'visible target confirmation')
  await web.button(labels.approve, 'explicit Android pairing approval', '[data-testid="confirmation-modal"]')
  await web.wait(web.text(labels.pairDone), 'approval sent')
  await waitNative(()=>native.paired, 'actual Android registration')
  expectedDatabase = createHash('sha256').update(JSON.stringify([target.server,actor.userID + ':' + target.device])).digest('hex') + '.db'
  beforeArchive = await nativeArchive()
  await settingsPage(web)
  await web.button(labels.refresh, 'refresh native paired directory')
  await web.wait('document.body.innerText.includes(' + JSON.stringify(target.device) + ')', 'native paired device visible')
  phase('native-revocation-and-web-rekey')
  await web.button(labels.revoke, 'select native device')
  await web.button(labels.revoke, 'confirm native revocation', '[data-testid="confirmation-modal"]')
  await web.wait(web.text(labels.rotate), 'revocation requires rekey')
  await web.field(labels.code, recoveryCode)
  await web.button(labels.rotate, 'rotate account keys')
  await web.wait(`!(${web.buttons(labels.rotate)}).length && !(${unexpectedAlerts}).length`, 'rotation finished')
  await waitNative(()=>native.revoked, 'native forced logout with reason')
  assert.deepEqual(await nativeArchive(),beforeArchive,'Native logout removed old encrypted databases')
  report.nativeArchiveRetained = {databaseFiles:beforeArchive.length,pairedDeviceDatabasePresent:true,plainSQLiteHeaderAbsent:true, limit:'Database file presence only; not post-revocation decryption'}
  native.allowRecovery=true
  await waitNative(()=>native.archiveComplete,'native recovery and explicit archive deletion',540000)
  recoveryCode=''
  report.explicitArchiveDeletionCompleted=true
  await runnerDone
  assert.equal(runnerExit.code,0)
  report.nativeRunner = JSON.parse(await fs.readFile(path.join(nativeOutput,'report.json')))
  assert.equal(report.nativeRunner.passed,true)
  assert.equal(web.exceptions.length,0)
  assert.deepEqual(report.unexpectedNetworkOrigins,[])
  report.success = true
} catch(error) {
  report.failure={phase:report.phases.at(-1),name:error.name,message:error.code==='ERR_ASSERTION'&&!String(error.message).startsWith('Timed out waiting for')?'Native UI acceptance assertion failed':String(error.message).slice(0,160)}
} finally {
  recoveryCode = ''
  report.runnerExit=runnerExit
  report.nativeInput = native.input
  report.nativePhases = native.phases
  report.nativePaired = native.paired
  report.nativeRevoked = native.revoked
  if(runner && runnerExit===undefined) {runner.kill('SIGTERM');await runnerDone}
  for(const {name,page} of pages) {
    if(live.has(page)) {
      try { await page.screenshot(path.join(output,name+'-last-screen.private.png')) } catch {}
      await page.stop();live.delete(page)
    }
  }
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve))
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Native main UI report:',path.join(output,'report.json'))
}
if(!report.success) process.exitCode=1
