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
const actor = JSON.parse(await fs.readFile(path.join(owned, 'smtp-reset-actor.json')))
const build = JSON.parse(await fs.readFile(path.join(base, 'protected-ui-build-11.json')))
assert.equal(actor.pending, false)
assert.equal(build.serviceProject, settings.project)
assert.equal(build.releaseE2EEActivationChanged, false)
const output = await fs.mkdtemp(path.join(owned, 'smtp-reset-result-'))
const report = { success: false, phases: [], loginPlatforms: [], unexpectedNetworkOrigins: [], limits: ['Development-only actual Web main UI and local SMTP sink; not external email delivery or Release activation', 'Real chat email generation and SMTP transport; synthetic recipient only, no external relay'] }
const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex')
report.harness = {
  chatBuild: await hash(path.join(owned, 'share-generation-build-provenance.json')),
  driver: await hash(new URL(import.meta.url)),
  browser: await hash('/private/tmp/xim-e2ee-ui-browser.mjs'),
  desktopEntry: await hash('/private/tmp/xim-e2ee-ui-desktop-entry.cjs'),
  buildManifest: await hash(path.join(base, 'protected-ui-build-11.json')),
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
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(60202, '127.0.0.1', resolve) })
port = server.address().port
const origin = 'http://127.0.0.1:' + port
report.origin=origin
const live = new Set()
const pages = []
let accountMutations = 0
let chatToken = ""
let resetRequests = 0
const resetRequestIDs=[]
const requests = request => {
  const url = new URL(request.url)
  if(url.origin==='http://127.0.0.1:'+settings.ports.chat){
    const entry=Object.entries(request.headers??{}).find(([name])=>name.toLowerCase()==='token')
    if(entry)chatToken=entry[1]
    if(url.pathname==='/e2ee/account/reset'&&request.method==='POST'){resetRequests++;try{const body=JSON.parse(request.postData);resetRequestIDs.push(body.requestID??body.requestId??null)}catch{resetRequestIDs.push(null)}}
  }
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
  const profile=path.join(output,name+'-profile');try{await fs.access(profile)}catch{await fs.cp(path.join(owned,'smtp-reset-result-Qim9Oe/web-profile'),profile,{recursive:true,errorOnExist:true,force:false})}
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
let verification = ''
let previousMail=[]
const scope=createHash('sha256').update(JSON.stringify(['http://127.0.0.1:'+settings.ports.chat,actor.userID])).digest('hex')
const catalog=page=>page.evaluate(`new Promise((resolve,reject)=>{const q=indexedDB.open('xim-e2ee-devices');q.onsuccess=()=>{const db=q.result;const r=db.transaction('catalogs').objectStore('catalogs').get(${JSON.stringify(scope)});r.onsuccess=()=>{const v=JSON.parse(r.result);db.close();resolve(v)};r.onerror=()=>{db.close();reject(Error('read catalog'))}};q.onerror=()=>reject(Error('open catalog'))})`)
async function directory(){
  assert.ok(chatToken)
  const value=await new Promise((resolve,reject)=>{
    const body=JSON.stringify({userIDs:[actor.userID]})
    const request=http.request({hostname:'127.0.0.1',port:settings.ports.chat,path:'/e2ee/device/find',method:'POST',headers:{'Content-Type':'application/json',token:chatToken,operationID:'owned-smtp-reset-read','Content-Length':Buffer.byteLength(body)}},response=>{
      let raw='';response.setEncoding('utf8');response.on('data',part=>{raw+=part;if(raw.length>262144)request.destroy(Error('oversized directory'))});response.on('end',()=>{try{assert.equal(response.statusCode,200);resolve(JSON.parse(raw))}catch(error){reject(error)}})
    });request.on('error',reject);request.setTimeout(15000,()=>request.destroy(Error('directory timeout')));request.end(body)
  });assert.equal(value.errCode,0);assert.equal(value.data.users.length,1);return value.data.users[0]
}
async function mailboxCode(){
  const prefix=createHash('sha256').update(actor.email).digest('hex')+'-'
  const folder=path.join(owned,'qa-smtp/mailbox');const deadline=Date.now()+30000
  while(Date.now()<deadline){
    const files=(await fs.readdir(folder)).filter(name=>name.startsWith(prefix)&&name.endsWith('.eml')&&!previousMail.includes(name))
    if(files.length){assert.equal(files.length,1);const file=path.join(folder,files[0]);const mode=(await fs.stat(file)).mode&0o777;assert.equal(mode,0o600);const body=(await fs.readFile(file,'utf8')).replace(/=\r?\n/g,'');const match=body.match(/Your verification code is:\s*(\d{4,16})\b/);assert.ok(match,'Real SMTP mail contains a verification code');return match[1]}
    await delay(100)
  }
  throw Error('Local SMTP message absent')
}
const prepare=['Prepare reset and new recovery code','准备重置并生成新恢复码']
const confirm=['I saved the new code — reset account','已保存新恢复码，确认重置']
const emailCode=['Email code','邮箱验证码']
const codePattern='(document.body.innerText.match(/\\b[A-Z2-7]{4}(?:-[A-Z2-7]{4}){7}\\b/g)||[])'
try{
  phase('actual-login-and-enrollment')
  const web=await start('web');await web.wait("location.pathname.includes('chats')||location.pathname.includes('auth/login')",'original profile route');if(await web.evaluate("location.pathname.includes('auth/login')"))await login(web);await settingsPage(web)
  await web.wait('('+web.text(labels.ready)+') || ('+web.text(['An encryption reset is unfinished.','加密账号重置尚未完成'])+') || ('+web.buttons(labels.setup)+').length>0','original device status resolved')
  if(await web.evaluate('('+web.buttons(labels.setup)+').length>0')){
    phase('explicit-setup')
    await web.button(labels.setup,'initialize original empty profile')
    phase('generate-initial-recovery-code')
    await web.button(labels.create,'generate first recovery code')
    await web.wait(codePattern+'.length===1','initial recovery code visible')
    phase('publish-initial-enrollment')
    await web.button(labels.saved,'acknowledge initial recovery code')
  }
  await web.wait('('+web.text(labels.ready)+') || ('+web.text(['An encryption reset is unfinished.','加密账号重置尚未完成'])+')','original device or retained reset ready')
  phase('read-original-catalog-and-directory')
  const before=await catalog(web);const oldID=before.activeDeviceID;assert.match(oldID,/^xd_[a-f0-9]{32}$/)
  const oldScope=createHash('sha256').update(JSON.stringify(['http://127.0.0.1:'+settings.ports.chat,actor.userID+':'+oldID])).digest('hex')
  const oldFiles=await archiveEntries(web,oldScope);assert.ok(oldFiles.length)
  const oldDirectory=await directory()
  phase('prepare-reset-and-send-real-smtp-code')
  await web.field(['Email','邮箱'],actor.email);await web.button(prepare,'prepare reset')
  await web.wait('('+web.buttons(['Send code','发送验证码'])+').length===1','retained reset draft ready')
  report.resumedSavedReset=Boolean((await catalog(web)).reset)
  previousMail=await fs.readdir(path.join(owned,'qa-smtp/mailbox'))
  await web.button(['Send code','发送验证码'],'send actual email verification code')
  await web.wait(web.text(['A verification code was sent to your account email.','验证码已发送至本账号邮箱。']),'email delivery accepted')
  verification=await mailboxCode()
  report.smtp={realChatDelivery:true,syntheticRecipientOnly:true,privateMailboxMode:'0600',externalDelivery:false}
  const wrong=(verification[0]==='9'?'8':'9')+verification.slice(1)
  phase('wrong-code-rejected-with-account-unchanged')
  await web.field(emailCode,wrong);await web.button(confirm,'open reset confirmation');await web.button(confirm,'confirm wrong code','[data-testid="confirmation-modal"]')
  const requestDeadline=Date.now()+30000;while(resetRequests===0&&Date.now()<requestDeadline)await delay(100)
  await web.wait(`(${web.buttons(prepare)}).some(e=>!e.disabled&&e.getAttribute('aria-disabled')!=='true') && (${web.text(['Incorrect verification code.','验证码错误'])})`,'wrong code rejected after pending operation completes')
  assert.equal(resetRequests,1)
  assert.deepEqual(await directory(),oldDirectory,'Wrong code changed remote identity')
  const failed=await catalog(web);assert.equal(failed.activeDeviceID,oldID);assert.ok(failed.reset)
  assert.deepEqual(await archiveEntries(web,oldScope),oldFiles)
  report.wrongCode={remoteDirectoryUnchanged:true,currentDeviceUnchanged:true,oldDatabaseRetained:true}
  phase('resume-same-reset-with-valid-email-code')
  await web.button(prepare,'resume retained reset draft')
  await web.field(emailCode,verification);await web.button(confirm,'open valid reset confirmation');await web.button(confirm,'confirm valid reset','[data-testid="confirmation-modal"]')
  await web.wait(web.text(labels.ready)+' && !('+web.text(['An encryption reset is unfinished.','加密账号重置尚未完成'])+')','new reset device active')
  const after=await catalog(web);assert.notEqual(after.activeDeviceID,oldID);assert.equal(after.reset,undefined)
  const nextDirectory=await directory();assert.notEqual(nextDirectory.amkPub,oldDirectory.amkPub);assert.equal(nextDirectory.amkVersion,oldDirectory.amkVersion+1)
  assert.ok(!nextDirectory.devices.some(d=>d.deviceID===oldID&&d.status===1))
  assert.ok(nextDirectory.devices.some(d=>d.deviceID===after.activeDeviceID&&d.status===1))
  assert.deepEqual(await archiveEntries(web,oldScope),oldFiles)
  assert.equal(resetRequests,2);assert.ok(resetRequestIDs[0]);assert.equal(resetRequestIDs[0],resetRequestIDs[1])
  report.reset={sameRequestResumed:true,accountRootReplaced:true,amkVersionIncrement:1,oldDeviceInactive:true,newDeviceRegistered:true,oldDatabaseRetained:true,requestCount:resetRequests}
  phase('browser-process-reopen-retains-new-device-and-old-archive')
  await web.stop();live.delete(web)
  const reopened=await start('web');await reopened.wait("location.pathname.includes('chats')||location.pathname.includes('auth/login')",'reopen route')
  if(await reopened.evaluate("location.pathname.includes('auth/login')"))await login(reopened)
  await settingsPage(reopened);await reopened.wait(reopened.text(labels.ready),'reopened new device active')
  assert.equal((await catalog(reopened)).activeDeviceID,after.activeDeviceID);assert.deepEqual(await archiveEntries(reopened,oldScope),oldFiles)
  report.reopen={newDeviceActive:true,oldArchiveRetained:true}
  assert.deepEqual(report.unexpectedNetworkOrigins,[]);assert.ok(pages.every(({page})=>page.exceptions.length===0))
  report.success=true
}catch(error){report.failure={phase:report.phases.at(-1),name:error.name,stackFrames:String(error.stack).split('\n').filter(line=>line.trim().startsWith('at ')).slice(0,4),location:String(error.stack).split('\n').find(line=>/xim-e2ee-smtp-reset-ui[0-9]*\.mjs:/.test(line))?.trim(),message:error.code==='ERR_ASSERTION'?'SMTP reset acceptance assertion failed':String(error.message).slice(0,180)}}
finally{
  report.observedResetRequests=resetRequests
  recoveryCode='';verification='';chatToken=''
  for(const {name,page} of pages)if(live.has(page)){try{await page.screenshot(path.join(output,name+'-last-screen.private.png'))}catch{}await page.stop();live.delete(page)}
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve))
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');console.log('SMTP reset main UI report:',path.join(output,'report.json'))
}
if(!report.success)process.exitCode=1
