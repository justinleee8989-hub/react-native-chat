import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { openUI } from './xim-e2ee-group-remove-ui-browser.mjs'

process.umask(0o077)
const base = '/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127'
const owned = path.join(base, 'business-stack')
const settings = JSON.parse(await fs.readFile(path.join(owned, 'endpoints.json')))
const actors = JSON.parse(await fs.readFile(path.join(owned, 'group-remove-push-actors.json')))
let actor = actors.alice
const build = JSON.parse(await fs.readFile(path.join(base, 'protected-ui-build-11.json')))
assert.equal(actor.pending, false)
assert.equal(build.serviceProject, settings.project)
assert.equal(build.releaseE2EEActivationChanged, false)
const output = await fs.mkdtemp(path.join(owned, 'call-ui-result-'))
const report = { success: false, phases: [], loginPlatforms: [], unexpectedNetworkOrigins: [], limits: ['Development-only actual Web main UI and owned LiveKit; synthetic camera/microphone sources; group admission and removal of a noncalling member during an ongoing call; not physical-device acceptance'] }
const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex')
report.harness = {
  driver: await hash(new URL(import.meta.url)),
  browser: await hash('/private/tmp/xim-e2ee-group-remove-ui-browser.mjs'),
  desktopEntry: await hash('/private/tmp/xim-e2ee-group-remove-desktop-entry.cjs'),
  buildManifest: await hash(path.join(base, 'protected-ui-build-11.json')),
}
report.syntheticAudio = {sha256:await hash(path.join(owned,'synthetic-call-speech.wav')),purpose:'Locally synthesized spoken QA phrase; no real microphone or user speech'}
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
// Observe native browser objects and fixed worker acknowledgements without
// changing their methods, key material, frames, or product room state.
const observeMedia = `(() => {
  const state = { peers: [], workerEvents: [], notices: [], audioContexts: [], audioSources: [] };
  window.AudioContext = new Proxy(window.AudioContext,{construct(Target,args,newTarget) {
    const context = Reflect.construct(Target,args,newTarget); state.audioContexts.push(context);
    const create=context.createMediaStreamSource.bind(context);
    context.createMediaStreamSource=(...inputs)=>{const source=create(...inputs);state.audioSources.push(source);return source;};
    return context;
  }});
  Object.defineProperty(window,'__ximQaMedia',{value:state});
  new MutationObserver(()=>{for(const el of document.querySelectorAll('[aria-live=\"polite\"]')){const value=el.innerText?.trim();if(value&&value.length<250&&!value.includes('xim-pair:')&&!state.notices.includes(value))state.notices.push(value)}}).observe(document,{childList:true,subtree:true,characterData:true});
  window.RTCPeerConnection = new Proxy(window.RTCPeerConnection,{construct(Target,args,newTarget) {
    const peer = Reflect.construct(Target,args,newTarget); state.peers.push(peer); return peer;
  }});
  window.Worker = new Proxy(window.Worker,{construct(Target,args,newTarget) {
    const worker = Reflect.construct(Target,args,newTarget);
    if(String(args[0]).endsWith('/xim-e2ee/v9/livekit-worker.js')) worker.addEventListener('message',event=>{
      const value=event.data;
      if(value?.kind==='ximKeyInstalled') state.workerEvents.push({kind:value.kind,index:value.data.index,at:performance.now()});
      else if(value?.kind==='ximFrameReady') state.workerEvents.push({kind:value.kind,at:performance.now()});
      else if(value?.kind==='enable') state.workerEvents.push({kind:value.kind,enabled:value.data?.enabled,local:value.data?.local,at:performance.now()});
      else if(value?.kind==='error') state.workerEvents.push({kind:'error',at:performance.now()});
    });
    return worker;
  }});
})()`
const decodedAudio = `(async()=>{
  const state=window.__ximQaMedia;
  const sources=state.audioSources.filter(s=>s.context.state==='running'&&s.mediaStream.getAudioTracks().some(t=>state.peers.some(p=>p.getReceivers().some(r=>r.track===t))));
  let peak=0;
  for(const source of sources){
    const analyser=source.context.createAnalyser();source.connect(analyser);
    try{const values=new Float32Array(analyser.fftSize);for(let i=0;i<20;i++){analyser.getFloatTimeDomainData(values);for(const v of values)peak=Math.max(peak,Math.abs(v));await new Promise(r=>setTimeout(r,50));}}
    finally{source.disconnect(analyser);analyser.disconnect();}
  }
  return {peak,productionSources:sources.length};
})()`
const mediaSnapshot = `(async()=>{
  const state=window.__ximQaMedia;
  const rows=[];
  for(const peer of state.peers) {
    const stats=await peer.getStats();
    for(const item of stats.values()) if(item.type==='inbound-rtp' || item.type==='outbound-rtp' || item.type==='media-source')
      rows.push({type:item.type,kind:item.kind,bytesReceived:item.bytesReceived,bytesSent:item.bytesSent,framesDecoded:item.framesDecoded,totalAudioEnergy:item.totalAudioEnergy,totalSamplesReceived:item.totalSamplesReceived,concealedSamples:item.concealedSamples,silentConcealedSamples:item.silentConcealedSamples,totalSamplesDuration:item.totalSamplesDuration,decoderImplementation:item.decoderImplementation});
  }
  const tracks=stream=>stream?.getAudioTracks().map(t=>({id:t.id,enabled:t.enabled,muted:t.muted,readyState:t.readyState,receiver:state.peers.some(pc=>pc.getReceivers().some(r=>r.track===t))}));
  return {notices:state.notices,workerEvents:state.workerEvents,media:rows,audioElements:Array.from(document.querySelectorAll('audio')).map(el=>({muted:el.muted,volume:el.volume,tracks:tracks(el.srcObject)})),audioSources:state.audioSources.map(s=>({context:s.context.state,tracks:tracks(s.mediaStream)})),audioContexts:state.audioContexts.map(c=>({state:c.state,time:c.currentTime,sampleRate:c.sampleRate})),receivers:state.peers.flatMap(pc=>pc.getReceivers().map(r=>({kind:r.track?.kind,enabled:r.track?.enabled,muted:r.track?.muted,readyState:r.track?.readyState})))};
})()`
try {
  const clients = {}
  let recoveryCode
  for(const name of ['alice','bob','charlie']) {
    phase(name+'-main-ui-enrollment')
    actor=actors[name]
    const page=await start(name)
    await page.rpc('Page.addScriptToEvaluateOnNewDocument',{source:observeMedia})
    await page.navigate(origin+'/')
    await login(page);await settingsPage(page)
    await page.button(labels.setup,'explicit local setup')
    await page.button(labels.create,'generate recovery code')
    await page.wait(page.text(labels.saved),'save recovery code acknowledgement')
    if(name==='alice') recoveryCode=await page.evaluate("(document.body.innerText.match(/\\b[A-Z2-7]{4}(?:-[A-Z2-7]{4}){7}\\b/g)||[])[0]")
    await page.button(labels.saved,'register synthetic test device')
    await page.wait(page.text(labels.ready),'device active')
    clients[name]=page
  }
  const {alice,bob}=clients
  phase('pair-desktop-controller-with-caller')
  actor=actors.alice
  assert.match(recoveryCode,/^[A-Z2-7]{4}(?:-[A-Z2-7]{4}){7}$/)
  const desktop=await start('desktop',true)
  await login(desktop);await settingsPage(desktop,true)
  await desktop.button(labels.setup,'desktop explicit encryption setup')
  await desktop.button(labels.receive,'desktop pairing receiver')
  await desktop.button(labels.payload,'desktop pairing payload')
  const payload=await desktop.evaluate("document.body.innerText.split('\\n').find(line=>line.startsWith('xim-pair:v1:'))")
  assert.ok(typeof payload==='string'&&payload.length<4096)
  const target=JSON.parse(payload.slice('xim-pair:v1:'.length)).request
  assert.equal(target.user,actors.alice.userID)
  await alice.button(labels.approve,'authorize controller')
  await alice.field(labels.payload,payload)
  await alice.button(labels.inspect,'inspect desktop controller')
  await alice.wait('document.body.innerText.includes('+JSON.stringify(target.device)+')','desktop identity confirmation')
  await alice.button(labels.approve,'confirm controller pairing','[data-testid="confirmation-modal"]')
  await alice.wait(alice.text(labels.pairDone),'controller authorization sent')
  await desktop.wait(desktop.text(labels.ready),'desktop controller registered')
  await settingsPage(desktop,true)
  await desktop.button(labels.refresh,'controller refresh device list')
  phase('create-protected-group-through-desktop-ui')
  const check = async (page,name) => {
    const selector='[role="checkbox"][aria-label="'+name+'"]';
    await page.wait(`!!document.querySelector(${JSON.stringify(selector)})`,'friend checkbox');
    const point=await page.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await page.rpc('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    await page.rpc('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
    await page.wait(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-checked')==='true'`,'friend selected');
  }
  await desktop.navigate('app://xim/chats/groups/create')
  await desktop.wait("!!document.querySelector('input[placeholder=\"Name the group\"]')",'group name field')
  await desktop.evaluate(`(()=>{const el=document.querySelector('input[placeholder="Name the group"]');el.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'E2EE Epoch QA');el.dispatchEvent(new Event('input',{bubbles:true}));return true})()`)
  await check(desktop,'E2EE QA bob')
  await desktop.button(['Create','创建'],'create protected group')
  await desktop.wait("location.pathname.startsWith('/chats/sg_')",'created group conversation',60000)
  const conversationID=await desktop.evaluate("decodeURIComponent(location.pathname.split('/').at(-1))")
  assert.ok(conversationID.startsWith('sg_'));const groupID=conversationID.slice(3)
  const sendDesktopGroupText=async text=>{
    await desktop.navigate('app://xim/chats/'+encodeURIComponent(conversationID))
    await desktop.field(['Message','消息'],text)
    await desktop.button(['send','Send','发送'],'send encrypted group message')
    await desktop.wait(`document.body.innerText.includes(${JSON.stringify(text)})&&!Array.from(document.querySelectorAll('textarea')).some(e=>e.value===${JSON.stringify(text)})`,'message appears and composer clears')
  }
  // The creating device owns explicit admission; its first send creates the MLS group.
  await sendDesktopGroupText('Synthetic group initialization')
  phase('actual-group-call-invitation-and-join')
  await bob.navigate(origin+'/chats/'+encodeURIComponent(conversationID))
  await bob.wait(bob.text(['Synthetic group initialization']),'peer receives creator encrypted initialization')
  await alice.navigate(origin+'/chats/groups/'+encodeURIComponent(groupID))
  await alice.button(['Call','音视频通话'],'start actual group call')
  await bob.button(['Join call','加入通话'],'join encrypted group call')
  const encryptedReady = "window.__ximQaMedia?.workerEvents.some(x=>x.kind==='ximKeyInstalled') && window.__ximQaMedia.workerEvents.some(x=>x.kind==='ximFrameReady') && window.__ximQaMedia.workerEvents.some(x=>x.kind==='enable'&&x.local&&x.enabled)"
  await alice.wait(encryptedReady,'caller encrypted media worker ready')
  await bob.wait(encryptedReady,'callee encrypted media worker ready')
  phase('bidirectional-real-audio-and-video')
  await alice.button(['Camera','摄像头'],'caller camera')
  await bob.button(['Camera','摄像头'],'callee camera')
  for (const page of [alice,bob]) await page.evaluate("(() => { const videos=Array.from(document.querySelectorAll('video'));videos.at(-1)?.scrollIntoView({block:'center'});return true })()")
  const liveMedia = `(async()=>{const snapshot=await ${mediaSnapshot};return (await ${decodedAudio}).peak>0.0001 && snapshot.media.some(x=>x.type==='inbound-rtp'&&x.kind==='video'&&x.framesDecoded>5)})()`
  await delay(8000)
  const wiring={alice:await alice.evaluate(mediaSnapshot),bob:await bob.evaluate(mediaSnapshot)}
  await fs.writeFile(path.join(output,'initial-audio-wiring.json'),JSON.stringify(wiring,null,2)+'\n')
  await alice.wait(liveMedia,'caller decodes peer audio and video')
  await bob.wait(liveMedia,'callee decodes peer audio and video')
  report.decodedAudio={alice:await alice.evaluate(decodedAudio),bob:await bob.evaluate(decodedAudio)}
  report.audioMeasurement='PCM amplitude sampled from actual product WebAudio receive sources, without creating or replacing a MediaStream source or output sink'
  report.media = {alice:await alice.evaluate(mediaSnapshot),bob:await bob.evaluate(mediaSnapshot)}
  for(const snapshot of Object.values(report.media)) {
    assert.ok(!snapshot.workerEvents.some(x=>x.kind==='error'||(x.kind==='enable'&&x.local&&!x.enabled)))
  }
  await alice.screenshot(path.join(output,'caller-connected.png'))
  await bob.screenshot(path.join(output,'callee-connected.png'))
  phase('admit-member-during-active-encrypted-call')
  const keyBefore={alice:report.media.alice.workerEvents.filter(e=>e.kind==='ximKeyInstalled').at(-1).index,bob:report.media.bob.workerEvents.filter(e=>e.kind==='ximKeyInstalled').at(-1).index}
  const documentBefore={alice:await alice.evaluate('performance.timeOrigin'),bob:await bob.evaluate('performance.timeOrigin')}
  await desktop.navigate('app://xim/chats/groups/invite?id='+encodeURIComponent(groupID))
  await check(desktop,'E2EE QA charlie')
  await desktop.button(['Invite (1)','邀请(1)','邀请 (1)'],'authorize and invite new encrypted member')
  await desktop.wait("!location.pathname.endsWith('/invite')",'member invitation completed',60000)
  await sendDesktopGroupText('Synthetic authorized member admission')
  for(const [name,page] of [['alice',alice],['bob',bob]]) {
    await page.wait(`window.__ximQaMedia.workerEvents.some(e=>e.kind==='ximKeyInstalled'&&e.index!==${keyBefore[name]})`,'new call epoch installed',60000)
    await page.wait(liveMedia,'media resumes after member admission',60000)
    assert.equal(await page.evaluate('performance.timeOrigin'),documentBefore[name])
  }
  const after={alice:await alice.evaluate(mediaSnapshot),bob:await bob.evaluate(mediaSnapshot)}
  const peaks={alice:await alice.evaluate(decodedAudio),bob:await bob.evaluate(decodedAudio)}
  for(const name of ['alice','bob']) {
    assert.ok(peaks[name].peak>0.0001)
    assert.ok(!after[name].workerEvents.some(e=>e.kind==='error'||(e.kind==='enable'&&e.local&&!e.enabled)))
    assert.ok(after[name].media.some(x=>x.type==='inbound-rtp'&&x.kind==='video'&&x.framesDecoded>5))
  }
  report.ongoingEpochChange={keyBefore,keyAfter:{alice:after.alice.workerEvents.filter(e=>e.kind==='ximKeyInstalled').at(-1).index,bob:after.bob.workerEvents.filter(e=>e.kind==='ximKeyInstalled').at(-1).index},decodedAudio:peaks,sameDocuments:true,media:after}
  phase('remove-noncalling-member-during-active-encrypted-call')
  const beforeRemoval={alice:after.alice.workerEvents.filter(e=>e.kind==='ximKeyInstalled').at(-1).index,bob:after.bob.workerEvents.filter(e=>e.kind==='ximKeyInstalled').at(-1).index}
  await desktop.navigate('app://xim/chats/groups/members?id='+encodeURIComponent(groupID)+'&manage=1')
  const memberSelect="(()=>{const hints=['Tap a member to make them an admin, mute or remove them.','点成员可设置管理员、禁言或移出群组。'];let scope=Array.from(document.querySelectorAll('*')).find(e=>e.children.length===0&&hints.includes(e.textContent.trim()));while(scope&&!Array.from(scope.querySelectorAll('[role=\"button\"],button')).some(e=>e.innerText.includes('E2EE QA alice')))scope=scope.parentElement;if(!scope)return [];return Array.from(scope.querySelectorAll('[role=\"button\"],button')).filter(e=>e.getClientRects().length&&!e.closest('[aria-hidden=\"true\"]')&&e.innerText.includes('E2EE QA charlie'))})()"
  await desktop.wait('('+memberSelect+').length===1','select actual member row')
  const memberPoint=await desktop.evaluate('(()=>{const e=('+memberSelect+')[0];e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
  await desktop.rpc('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...memberPoint})
  await desktop.rpc('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...memberPoint})
  await desktop.button(['Remove from group','移出群组'],'select group member removal')
  await desktop.button(['Remove','移出'],'confirm selected synthetic member removal','[data-testid="confirmation-modal"]')
  await desktop.wait('!('+memberSelect+').length','removed member no longer listed')
  const removed={}
  for(const [name,page] of [['alice',alice],['bob',bob]]){
    await page.wait(`window.__ximQaMedia.workerEvents.some(e=>e.kind==='ximKeyInstalled'&&e.index!==${beforeRemoval[name]}&&e.index!==${keyBefore[name]})`,'removal call epoch installed',60000)
    await page.wait(liveMedia,'existing call decrypts media after removal',60000)
    assert.equal(await page.evaluate('performance.timeOrigin'),documentBefore[name])
    const snapshot=await page.evaluate(mediaSnapshot);const audio=await page.evaluate(decodedAudio)
    assert.ok(audio.peak>0.0001)
    assert.ok(!snapshot.workerEvents.some(e=>e.kind==='error'||(e.kind==='enable'&&e.local&&!e.enabled)))
    removed[name]={keyIndex:snapshot.workerEvents.filter(e=>e.kind==='ximKeyInstalled').at(-1).index,decodedAudio:audio,media:snapshot}
  }
  report.ongoingMemberRemoval={retainedCallers:['alice','bob'],removedMember:'synthetic charlie (not participating in call)',sameDocuments:true,media:removed}
  phase('remove-active-callee-through-actual-group-ui')
  await desktop.navigate('app://xim/chats/groups/members?id='+encodeURIComponent(groupID)+'&manage=1')
  const bobSelect=memberSelect.replace('E2EE QA charlie','E2EE QA bob')
  await desktop.wait('('+bobSelect+').length===1','select actual active callee member')
  const bobPoint=await desktop.evaluate('(()=>{const e=('+bobSelect+')[0];e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
  await desktop.rpc('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...bobPoint})
  await desktop.rpc('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...bobPoint})
  await desktop.button(['Remove from group','移出群组'],'remove active callee membership')
  await desktop.button(['Remove','移出'],'confirm active callee removal','[data-testid="confirmation-modal"]')
  await bob.wait("window.__ximQaMedia.peers.length>0&&window.__ximQaMedia.peers.every(peer=>peer.connectionState==='closed')",'removed callee stops every media peer',60000)
  assert.equal(await bob.evaluate('performance.timeOrigin'),documentBefore.bob)
  report.activeCalleeRemoved={allPeerConnectionsClosed:true,sameDocument:true,withoutAdditionalMessage:true}
  report.ongoingMemberRemoval.withoutAdditionalMessage=true
  if(await alice.evaluate("window.__ximQaMedia.peers.some(peer=>peer.connectionState!=='closed')"))
  await alice.button(['Hang up','挂断'],'hang up group call')
  for(const page of [alice,bob]) await page.wait("window.__ximQaMedia.peers.every(peer=>peer.connectionState==='closed')",'group peer connections closed')
  assert.deepEqual(report.loginPlatforms,[5,5,5,4])
  for(const {page} of pages) assert.equal(page.exceptions.length,0)
  assert.deepEqual(report.unexpectedNetworkOrigins,[])
  report.success=true
} catch(error) {
  report.failure={phase:report.phases.at(-1),name:error.name,message:error.code==='ERR_ASSERTION'?'Actual encrypted call assertion failed':String(error.message).slice(0,160)}
} finally {
  report.navigation=Object.fromEntries(pages.map(({name,page})=>[name,page.navigation]))
  for(const {name,page} of pages) {
    if(!live.has(page))continue
    try {report[name+'Media']=await page.evaluate(mediaSnapshot)}catch{}
    try {await page.screenshot(path.join(output,name+'-last.private.png'))}catch{}
  }
  for(const page of live)await page.stop()
  live.clear()
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve))
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Encrypted main UI call report:',path.join(output,'report.json'))
}
if(!report.success)process.exitCode=1
