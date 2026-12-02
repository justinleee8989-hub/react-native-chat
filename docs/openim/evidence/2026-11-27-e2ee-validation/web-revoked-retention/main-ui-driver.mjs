import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { openUI } from './xim-e2ee-archive-ui-browser.mjs'

process.umask(0o077)
const base = '/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127'
const owned = path.join(base, 'business-stack')
const settings = JSON.parse(await fs.readFile(path.join(owned, 'endpoints.json')))
const actor = JSON.parse(await fs.readFile(path.join(owned, 'archive-ui-actor.json')))
const build = JSON.parse(await fs.readFile(path.join(base, 'protected-ui-build-8.json')))
assert.equal(actor.pending, false)
assert.equal(build.serviceProject, settings.project)
assert.equal(build.releaseE2EEActivationChanged, false)
const output = await fs.mkdtemp(path.join(owned, 'ui-result-'))
const report = { success: false, phases: [], loginPlatforms: [], unexpectedNetworkOrigins: [], limits: ['Development-only actual Web/macOS UI; not a Release activation or physical-device acceptance'] }
const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex')
report.harness = {
  driver: await hash(new URL(import.meta.url)),
  browser: await hash('/private/tmp/xim-e2ee-archive-ui-browser.mjs'),
  desktopEntry: await hash('/private/tmp/xim-e2ee-archive-desktop-entry.cjs'),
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
const server = http.createServer(async (req, res) => {
  try {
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
  let selected;try {selected=await root.getDirectoryHandle(${JSON.stringify('xim-e2ee-' + scope)}, {create:false})} catch(error) {if(error.name==='NotFoundError')return [];throw error}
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
try {
  phase('browser-main-login-and-enrollment')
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
  await web.wait("(document.body.innerText.match(/xd_[a-f0-9]{32}/g)||[]).length>0", 'browser device identity')
  const initial = await deviceIDs(web)
  assert.equal(initial.length, 1)
  await web.screenshot(path.join(output, 'web-enrolled.png'))

  phase('desktop-main-login-and-explicit-pairing')
  const desktop = await start('desktop', true)
  await login(desktop)
  await settingsPage(desktop, true)
  await desktop.button(labels.setup, 'desktop explicit local setup')
  await desktop.button(labels.receive, 'desktop pairing receiver')
  await desktop.button(labels.payload, 'show new device pairing payload')
  const payload = await desktop.evaluate("document.body.innerText.split('\\n').find(line=>line.startsWith('xim-pair:v1:'))")
  assert.ok(typeof payload === 'string' && payload.length < 4096)
  const target = JSON.parse(payload.slice('xim-pair:v1:'.length)).request
  assert.equal(target.user, actor.userID)
  assert.equal(target.server, 'http://127.0.0.1:' + settings.ports.chat)
  await web.button(labels.approve, 'open pairing approval')
  await web.field(labels.payload, payload)
  await web.button(labels.inspect, 'inspect target before approval')
  await web.wait('document.body.innerText.includes(' + JSON.stringify(target.device) + ')', 'visible target confirmation')
  await web.button(labels.approve, 'explicit pairing approval', '[data-testid="confirmation-modal"]')
  await web.wait(web.text(labels.pairDone), 'approval sent')
  await desktop.wait(desktop.text(labels.ready), 'desktop received real business notification and registered')
  await settingsPage(web)
  await web.button(labels.refresh, 'refresh actual paired directory')
  await web.wait('document.body.innerText.includes(' + JSON.stringify(target.device) + ')', 'paired device visible')
  assert.deepEqual((await deviceIDs(web)).sort(), [initial[0], target.device].sort())
  await settingsPage(desktop, true)
  await desktop.wait(desktop.text(labels.ready), 'desktop remains active alongside Web')
  const desktopScope = createHash('sha256').update(JSON.stringify(['http://127.0.0.1:' + settings.ports.chat, actor.userID + ':' + target.device])).digest('hex')
  const desktopArchives = await archiveEntries(desktop, desktopScope)
  assert.ok(desktopArchives.length > 0, 'Paired desktop has no persisted encrypted archive')
  const keyFile = path.join(output, 'desktop-profile', 'xim-e2ee-keyring', desktopScope + '.key')
  const wrappedKey = await hash(keyFile)
  const desktopPageEpoch = await desktop.evaluate('performance.timeOrigin')
  await desktop.screenshot(path.join(output, 'desktop-paired.png'))
  assert.ok(report.loginPlatforms.includes(4) && report.loginPlatforms.includes(5), 'Actual product login did not use distinct macOS/Web platforms')

  phase('explicit-device-revocation-and-key-rotation')
  await web.button(labels.revoke, 'select the single other device')
  await web.button(labels.revoke, 'confirm revocation', '[data-testid="confirmation-modal"]')
  await web.wait(web.text(labels.rotate), 'revocation requires rekey')
  await web.field(labels.code, recoveryCode)
  await web.button(labels.rotate, 'rotate account keys')
  await web.wait(`!(${web.buttons(labels.rotate)}).length && !(${unexpectedAlerts}).length`, 'rotation finished')
  await web.screenshot(path.join(output, 'web-after-revocation.png'))
  // Receiving push revocation is a separate observation from the directory UI.
  await desktop.wait(`performance.timeOrigin !== ${JSON.stringify(desktopPageEpoch)} && Array.from(document.querySelectorAll('input[type="password"]')).some(element=>!element.disabled&&!element.readOnly)`, 'revoked desktop logout finished and fresh login page loaded', 45000)
  await desktop.wait(desktop.text(['This device’s encryption identity was revoked or has expired.', '此设备的加密身份已撤销或已过期。']), 'revoked desktop notified', 45000)
  assert.deepEqual(await archiveEntries(desktop, desktopScope), desktopArchives, 'Forced logout removed old OPFS files')
  assert.equal(await hash(keyFile), wrappedKey, 'Forced logout removed or replaced the old wrapped device key')
  report.revokedDesktopArchiveRetained = { files: desktopArchives.length, sameWrappedKey: true, limit: 'File presence and wrapped-key identity; not a post-revocation decryption attempt' }
  phase('desktop-recovery-retains-old-archive')
  await login(desktop)
  await settingsPage(desktop,true)
  await desktop.wait(`(${desktop.buttons(labels.setup)}).length||(${desktop.buttons(labels.restore)}).length`,'replacement enrollment ready')
  if(await desktop.evaluate(`(${desktop.buttons(labels.setup)}).length>0`))await desktop.button(labels.setup,'set up replacement identity')
  await desktop.field(labels.code,recoveryCode)
  await desktop.button(labels.restore,'restore replacement device')
  await desktop.wait(desktop.text(labels.ready),'replacement device active')
  assert.deepEqual(await archiveEntries(desktop,desktopScope),desktopArchives)
  assert.equal(await hash(keyFile),wrappedKey)
  const currentKeys=(await fs.readdir(path.dirname(keyFile))).filter(name=>name.endsWith('.key')&&name!==path.basename(keyFile))
  assert.equal(currentKeys.length,1)
  const currentScope=currentKeys[0].slice(0,-4)
  const currentArchive=await archiveEntries(desktop,currentScope)
  const currentKeyHash=await hash(path.join(path.dirname(keyFile),currentKeys[0]))
  assert.ok(currentArchive.length>0)
  const removeLabels=['Delete this old database','删除这份旧数据库']
  await desktop.button(['Refresh retained databases','刷新旧数据库列表'],'load retained archives')
  await desktop.button(removeLabels,'select one old database')
  await desktop.wait(`document.querySelector('[data-testid="confirmation-modal"]')?.innerText.includes(${JSON.stringify(target.device)})`,'confirmation names selected archive')
  await desktop.button(['Cancel','取消'],'cancel archive deletion','[data-testid="confirmation-modal"]')
  assert.deepEqual(await archiveEntries(desktop,desktopScope),desktopArchives)
  assert.equal(await hash(keyFile),wrappedKey)
  phase('explicit-single-archive-deletion')
  await desktop.button(removeLabels,'select old archive again')
  await desktop.button(removeLabels,'confirm only selected old database','[data-testid="confirmation-modal"]')
  await desktop.wait(desktop.text(['No retained local databases','没有保留的旧本地数据库']),'archive removed from list')
  assert.deepEqual(await archiveEntries(desktop,desktopScope),[])
  await assert.rejects(fs.access(keyFile),error=>error.code==='ENOENT')
  assert.deepEqual(await archiveEntries(desktop,currentScope),currentArchive)
  assert.equal(await hash(path.join(path.dirname(keyFile),currentKeys[0])),currentKeyHash)
  assert.equal(await desktop.evaluate(desktop.text(labels.ready)),true)
  report.explicitArchiveDeletion={cancelPreservedFilesAndWrappedKey:true,selectedFilesAndWrappedKeyRemoved:true,currentFilesAndWrappedKeyUnchanged:true,activeDeviceRemainsRegistered:true}
  await desktop.stop(); live.delete(desktop)
  await web.stop(); live.delete(web)

  phase('fresh-browser-recovery-through-product-ui')
  const restored = await start('restored')
  await login(restored)
  await settingsPage(restored)
  await restored.button(labels.setup, 'fresh device explicit setup')
  await restored.wait(restored.text(labels.restore), 'fresh device offers recovery')
  assert.equal(await restored.evaluate(`(${unexpectedAlerts}).length`), 0, 'Unexpected error before recovery attempt')
  const beforeWrongCode = accountMutations
  const wrongCode = (recoveryCode[0] === 'A' ? 'B' : 'A') + recoveryCode.slice(1)
  await restored.field(labels.code, wrongCode)
  await restored.button(labels.restore, 'reject an incorrect recovery code')
  await restored.wait(`(${unexpectedAlerts}).length>0`, 'wrong recovery code visibly rejected')
  assert.equal(await restored.evaluate(restored.text(labels.ready)), false, 'Wrong recovery code activated the device')
  assert.equal(accountMutations, beforeWrongCode, 'Wrong recovery code caused an account or device mutation request')
  report.wrongRecoveryCodeRejectedWithoutAccountMutation = true
  await restored.field(labels.code, recoveryCode)
  await restored.button(labels.restore, 'recover using the saved code')
  await restored.wait(restored.text(labels.ready), 'fresh device recovery active')
  recoveryCode = ''
  await restored.screenshot(path.join(output, 'web-recovered.png'))
  for (const { page } of pages) assert.equal(page.exceptions.length, 0, 'Uncaught main UI exception')
  assert.deepEqual(report.unexpectedNetworkOrigins, [], 'Main UI contacted a service outside the owned stack')
  report.success = true
} catch (error) {
  // Assert values and DOM can contain a synthetic secret. Persist only the phase
  // and generic failure name; inspect private live state when troubleshooting.
  report.failure = { phase: report.phases.at(-1), name: error.name, message: error.code === 'ERR_ASSERTION' ? 'UI acceptance assertion failed' : String(error.message).slice(0, 160) }
} finally {
  recoveryCode = ''
  report.navigation = Object.fromEntries(pages.map(({ name, page }) => [name, { navigation: page.navigation, failures: page.failures, closeCalls: page.closeCalls }]))
  report.pageStates = {}
  for (const { name, page } of pages) {
    try { report.pageStates[name] = await page.evaluate("({origin:location.origin,path:location.pathname,title:document.title,inputLabels:Array.from(document.querySelectorAll('input')).map(x=>x.getAttribute('aria-label'))})") } catch { try { report.pageStates[name] = { exit: page.exitState(), targets: await page.targets() } } catch { report.pageStates[name] = { exit: page.exitState(), unavailable:true } } }
  }
  report.uncaughtExceptions = Object.fromEntries(pages.map(({ name, page }) => [name, page.exceptions.length]))
  for (const page of live) await page.stop()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log('Main UI evidence:', output)
  console.log(JSON.stringify(report))
}
process.exitCode = report.success ? 0 : 1
