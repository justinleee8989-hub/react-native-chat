import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execFileAsync=promisify(execFile)
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { openUI } from './xim-e2ee-ui-browser-diagnostic.mjs'
process.umask(0o077)
const base='/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127'
const root=path.join(base,'business-stack')
const settings=JSON.parse(await fs.readFile(path.join(root,'endpoints.json')))
const nativeActor=JSON.parse(await fs.readFile(path.join(root,'ios-archive5-actor.json')))
const actor=JSON.parse(await fs.readFile(path.join(root,'native-chat-peer-actor.json')))
const credentials=JSON.parse(await fs.readFile(path.join(root,'credentials.json')))
const build=JSON.parse(await fs.readFile(path.join(base,'protected-ui-build-13.json')))
assert.equal(settings.project,'xim-e2ee-qa-20261127');assert.equal(build.releaseE2EEActivationChanged,false)
assert.equal(actor.pending,false);assert.equal(nativeActor.pending,false)
const output=await fs.mkdtemp(path.join(root,'native-group-ui-'));const nativeOutput=path.join(output,'ios')
const report={success:false,phases:[],physicalDevice:false,releaseGateChanged:false,unexpectedOrigins:[],limits:['Actual iOS simulator and Web main UI over isolated real SDK services; synthetic messages only','Server ciphertext envelope and limited unique plaintext marker checks are not a comprehensive leakage audit']}
const messages=Array.from({length:7},(_,i)=>'XIMQA'+randomBytes(8).toString('hex')+'M'+i)
const caughtExceptions=[]
const controlToken=randomBytes(32).toString('hex');let conversationID;let webReceived=false;let complete=false;let nativeReady=false;let membershipReady=false
const phase=name=>{report.phases.push(name);console.log('Native/Web chat phase:',name)}
const files=new Map();async function inventory(dir){for(const entry of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())await inventory(file);else if(entry.isFile())files.set('/'+path.relative(build.web,file),file);else throw Error('Unexpected asset type')}}
await inventory(build.web)
let port
const server=http.createServer(async(req,res)=>{
 try{
  if(req.url.startsWith('/__native/')){
   assert.equal(req.method,'POST');assert.equal(req.headers.authorization,'Bearer '+controlToken)
   let raw='';for await(const part of req){raw+=part;assert.ok(raw.length<8192)}const body=JSON.parse(raw)
   const event=req.url.slice('/__native/'.length);let answer={}
   if(event==='configuration')answer={email:nativeActor.email,password:nativeActor.password}
   else if(event==='ready'){assert.ok(conversationID);nativeReady=true;answer={conversationID,messages}}
   else if(event==='status-metadata'){report.statusMetadata??=[];report.statusMetadata.push(body)}
   else if(event==='input-metadata'){report.inputMetadata??=[];report.inputMetadata.push(body)}
   else if(event==='open-route'){
    assert.ok(['encryption','chat'].includes(body.route));assert.ok(conversationID)
    const route=body.route==='encryption'?'encryption':conversationID
    await execFileAsync('xcrun',['simctl','openurl','047CB535-69FE-45FD-8A97-516DA94960B9','example://chats/'+route],{timeout:30000})
   }
   else if(event==='phase'){assert.match(body.name,/^[a-z-]{1,80}$/);phase(body.name)}
   else if(event==='membership-ready')answer={ready:membershipReady}
   else if(event==='web-received')answer={ready:webReceived}
   else if(event==='complete')complete=true
   else throw Error('Unknown control event')
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(answer));return
  }
  assert.equal(req.headers.host,'127.0.0.1:'+port);assert.ok(['GET','HEAD'].includes(req.method))
  const pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname)
  const file=files.get(pathname)??(!path.extname(pathname)?files.get('/index.html'):undefined)
  if(!file){res.writeHead(404);res.end();return}
  const type={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.ttf':'font/ttf','.woff2':'font/woff2'}[path.extname(file)]??'application/octet-stream'
  res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});res.end(req.method==='HEAD'?undefined:await fs.readFile(file))
 }catch(error){if(req.url.startsWith('/__native/'))report.controlFailure={event:req.url.split('/').at(-1),type:error.name};res.writeHead(500);res.end()}
})
await new Promise(resolve=>server.listen(54763,'127.0.0.1',resolve));port=server.address().port;const origin='http://127.0.0.1:'+port
const requests=req=>{const url=new URL(req.url);if(['http:','https:','ws:','wss:'].includes(url.protocol)&&!(url.hostname==='127.0.0.1'&&[port,...Object.values(settings.ports)].includes(Number(url.port))))report.unexpectedOrigins.push(url.origin)}
report.origin=origin;await fs.writeFile(path.join(output,'qa-origin.json'),JSON.stringify({origin}));
const profile=path.join(output,'web-profile');await fs.cp(path.join(JSON.parse(await fs.readFile(path.join(root,'native-group-attempt6-profile.json'))).output,'web-profile'),profile,{recursive:true,force:false,errorOnExist:true});let page;let child;let ended;let childExit;let runnerLog
const wait=async(check,label,seconds=120)=>{const end=Date.now()+seconds*1000;while(!(await check())){assert.ok(Date.now()<end,'Timed out: '+label);assert.ok(childExit===undefined||childExit===0,'Native runner exited before '+label);await delay(500)}}
async function post(port,route,body,token){const res=await fetch('http://127.0.0.1:'+port+route,{method:'POST',headers:{'Content-Type':'application/json',operationID:'owned-native-chat-'+randomBytes(6).toString('hex'),...(token?{token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const value=await res.json();assert.equal(value.errCode,0,'Owned read endpoint failed: '+route);return value.data}
const sha=async file=>createHash('sha256').update(await fs.readFile(file)).digest('hex')
try{
 report.harness={driver:await sha(new URL(import.meta.url)),nativeArtifact:await sha(path.join(base,'ios-reset-resume-20261128/artifact.json')),webBuild:await sha(path.join(base,'protected-ui-build-13.json'))}
 page=await openUI({profile,onRequest:requests,onException:event=>caughtExceptions.push(event)});await page.navigate(origin+'/')
 await page.wait("location.pathname.includes('chats')||location.pathname.includes('/auth/login')",'initial route')
 if(await page.evaluate("location.pathname.includes('/auth/login')")){
  report.initialPeerSignInRequired=true
  await page.field(['Email','邮箱账号'],actor.email);await page.field(['Password','密码'],actor.password);await page.button(['Sign in','登录'],'sign in original peer')
 }
 await page.wait("location.pathname.includes('chats')&&!document.querySelector('input[type=\"password\"]')",'preserved peer session')
 await page.navigate(origin+'/chats/settings?section=security');await page.button(['End-to-end encryption','端到端加密'],'encryption settings')
 await page.wait(page.text(['This device is registered for end-to-end encryption.','此设备已登记，可用于端到端加密。']),'original peer remains registered')
 phase('web-peer-enrolled')
 await page.rpc('Debugger.enable');await page.rpc('Debugger.setPauseOnExceptions',{state:'all'})
 const auditToken=(await post(settings.ports.im_api,'/auth/get_admin_token',{secret:credentials.openim,userID:'imAdmin'})).token
 const users=await post(settings.ports.im_api,'/user/get_users_info',{userIDs:[nativeActor.userID]},auditToken)
 assert.equal(users.usersInfo.length,1);const nickname=users.usersInfo[0].nickname;assert.ok(nickname)
 const clickSelected=async expression=>{
  await page.wait(`(${expression}).length===1`,'unique intended UI target')
  const point=await page.evaluate(`(()=>{const el=(${expression})[0];el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await page.rpc('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await page.rpc('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point})
 }
 const check=async()=>{const selector='[role="checkbox"][aria-label='+JSON.stringify('Owned iOS E2EE QA')+']';await clickSelected(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}))`);await page.wait(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-checked')==='true'`,'native friend selected')}
 await page.navigate(origin+'/chats/people/'+encodeURIComponent(nativeActor.userID))
 await page.button(['More','更多'],'open friend detail actions')
 await clickSelected(`Array.from(document.querySelectorAll('[role="button"],button')).filter(e=>e.getClientRects().length&&!e.closest('[aria-hidden="true"]')&&['设置备注','Set remark'].some(t=>(e.getAttribute('aria-label')||e.innerText).includes(t)))`)
 await page.field(['Remark','好友备注'],'Owned iOS E2EE QA')
 await page.button(['OK','确定'],'save explicit test friend remark','[data-testid="confirmation-modal"]')
 await page.wait(`!document.querySelector('[data-testid="confirmation-modal"]')`,'friend remark save completed')
 report.fixtureFriendRemarkConfiguredThroughUI=true
 const groupRecord=path.join(root,'ios-native-group-target.json')
 let priorGroup;try{priorGroup=JSON.parse(await fs.readFile(groupRecord))}catch(error){if(error.code!=='ENOENT')throw error}
 if(!priorGroup){
  const joined=await post(settings.ports.im_api,'/group/get_joined_group_list',{fromUserID:actor.userID,pagination:{pageNumber:1,showNumber:100}},auditToken)
  const matching=joined.groups.filter(g=>g.groupName==='Native E2EE group QA'&&g.ownerUserID===actor.userID)
  assert.equal(matching.length,1,'Must preserve and uniquely identify the original created group')
  priorGroup={conversationID:'sg_'+matching[0].groupID,owner:actor.userID,member:nativeActor.userID,createdInAttempt:4}
  await fs.writeFile(groupRecord,JSON.stringify(priorGroup),{flag:'wx'})
 }
 assert.equal(priorGroup.owner,actor.userID);assert.equal(priorGroup.member,nativeActor.userID);conversationID=priorGroup.conversationID
 await page.navigate(origin+'/chats/'+encodeURIComponent(conversationID))
 report.originalFailedCreationGroupRetained=true
 assert.ok(conversationID.startsWith('sg_'));const groupID=conversationID.slice(3)
 const selectNativeMember=`(()=>{const hints=['Tap a member to make them an admin, mute or remove them.','点成员可设置管理员、禁言或移出群组。'];let scope=Array.from(document.querySelectorAll('*')).find(e=>e.children.length===0&&hints.includes(e.textContent.trim()));while(scope&&!Array.from(scope.querySelectorAll('[role="button"],button')).some(e=>e.innerText.includes(${JSON.stringify(nickname)})))scope=scope.parentElement;if(!scope)return [];return Array.from(scope.querySelectorAll('[role="button"],button')).filter(e=>e.getClientRects().length&&!e.closest('[aria-hidden="true"]')&&e.innerText.includes(${JSON.stringify(nickname)}))})()`
 await page.navigate(origin+'/chats/groups/members?id='+encodeURIComponent(groupID)+'&manage=1')
 await clickSelected(selectNativeMember);await page.button(['Remove from group','移出群组'],'remove member before explicit reauthorization');await page.button(['Remove','移出'],'confirm original owned member removal','[data-testid="confirmation-modal"]')
 await page.wait('!('+selectNativeMember+').length','original member removed for reauthorization')
 await page.navigate(origin+'/chats/groups/invite?id='+encodeURIComponent(groupID));await check();await page.button(['Invite (1)','邀请(1)','邀请 (1)'],'explicitly reauthorize original member')
 await page.wait("!location.pathname.endsWith('/invite')",'original member authorization completed',60000)
 report.originalGroupRecoveredThroughExplicitReinvite=true
 await page.navigate(origin+'/chats/'+encodeURIComponent(conversationID))
 phase('native-group-created-or-preserved')
 const priorWire=await post(settings.ports.im_api,'/msg/pull_msg_by_seq',{userID:actor.userID,seqRanges:[{conversationID,begin:1,end:64,num:64}]},auditToken)
 const priorRows=priorWire.msgs?.[conversationID]?.Msgs??[]
 const baselineSeq=Math.max(0,...priorRows.map(row=>Number(row.seq)))
 report.baselineEncryptedMessageCount=priorRows.filter(row=>row.contentType===110).length
 await fs.writeFile(path.join(output,'synthetic-messages.private.json'),JSON.stringify({messages,conversationID,baselineSeq}))
 runnerLog=await fs.open(path.join(output,'runner.private.log'),'wx',0o600)
 child=spawn('python3',['/private/tmp/xim-e2ee-ios-group-runner1.py'],{env:{...process.env,XIM_QA_NATIVE_OUTPUT:nativeOutput,XIM_QA_CONTROL_URL:origin,XIM_QA_CONTROL_TOKEN:controlToken},stdio:['ignore',runnerLog.fd,runnerLog.fd]})
 ended=new Promise(resolve=>child.once('exit',(code)=>{childExit=code;resolve()}))
 await wait(()=>nativeReady,'native active',360)
 const send=async text=>{await page.field(['Message','消息'],text);await page.button(['send','Send','发送'],'send encrypted text');await page.wait(`document.body.innerText.includes(${JSON.stringify(text)})&&!Array.from(document.querySelectorAll('textarea')).some(e=>e.value===${JSON.stringify(text)})`,'sent visible and composer cleared')}
 const receive=async text=>page.wait(`document.body.innerText.includes(${JSON.stringify(text)})`,'peer plaintext rendered',150000)
 await send(messages[0]);phase('web-sent-first')
 await receive(messages[1]);webReceived=true;phase('web-received-native-reply')
 await receive(messages[2]);phase('web-received-native-after-reopen')
 await page.stop();page=undefined
 page=await openUI({profile,onRequest:requests,onException:event=>caughtExceptions.push(event)});await page.navigate(origin+'/chats/'+encodeURIComponent(conversationID))
 await page.wait("!!document.querySelector('input[type=\"password\"]')||!!document.querySelector('textarea[aria-label=\"Message\"],textarea[aria-label=\"消息\"]')",'reopen rendered login or composer')
 if(await page.evaluate("!!document.querySelector('input[type=\"password\"]')")){
  report.peerSignInRequiredAfterProcessRestart=true
  await page.field(['Email','邮箱账号'],actor.email);await page.field(['Password','密码'],actor.password);await page.button(['Sign in','登录'],'same peer login after reopen')
  await page.wait("location.pathname.includes('chats')&&!document.querySelector('input[type=\"password\"]')",'reopened peer session')
  await page.navigate(origin+'/chats/'+encodeURIComponent(conversationID))
 }
 for(const message of messages.slice(0,3))await receive(message)
 phase('web-history-after-process-reopen');await send(messages[3])
 await wait(()=>report.phases.includes('native-offline-before-membership-change'),'native process stopped',150)
 await page.navigate(origin+'/chats/groups/members?id='+encodeURIComponent(groupID)+'&manage=1')
 const memberSelect=`(()=>{const hints=['Tap a member to make them an admin, mute or remove them.','点成员可设置管理员、禁言或移出群组。'];let scope=Array.from(document.querySelectorAll('*')).find(e=>e.children.length===0&&hints.includes(e.textContent.trim()));while(scope&&!Array.from(scope.querySelectorAll('[role="button"],button')).some(e=>e.innerText.includes(${JSON.stringify(nickname)})))scope=scope.parentElement;if(!scope)return [];return Array.from(scope.querySelectorAll('[role="button"],button')).filter(e=>e.getClientRects().length&&!e.closest('[aria-hidden="true"]')&&e.innerText.includes(${JSON.stringify(nickname)}))})()`
 await clickSelected(memberSelect);await page.button(['Remove from group','移出群组'],'remove original native member');await page.button(['Remove','移出'],'confirm owned group member removal','[data-testid="confirmation-modal"]')
 await page.wait('!('+memberSelect+').length','native member removed')
 phase('native-member-removed-while-offline')
 await page.navigate(origin+'/chats/'+encodeURIComponent(conversationID));await send(messages[4]);
 await wait(async()=>{const pulled=await post(settings.ports.im_api,'/msg/pull_msg_by_seq',{userID:actor.userID,seqRanges:[{conversationID,begin:1,end:64,num:64}]},auditToken);return (pulled.msgs?.[conversationID]?.Msgs??[]).filter(row=>row.contentType===110&&Number(row.seq)>baselineSeq).length===5},'absence message accepted before full-page navigation')
 phase('encrypted-absence-message-sent')
 await page.navigate(origin+'/chats/groups/invite?id='+encodeURIComponent(groupID));await check();await page.button(['Invite (1)','邀请(1)','邀请 (1)'],'reinvite original native member')
 await page.wait("!location.pathname.endsWith('/invite')",'native reinvitation completed',60000)
 await page.navigate(origin+'/chats/'+encodeURIComponent(conversationID));await send(messages[5]);membershipReady=true;phase('native-reinvited-and-new-message-sent')
 await receive(messages[6]);phase('web-received-rejoined-native-reply')
 await wait(()=>complete,'native final receipt',150);await wait(()=>childExit!==undefined,'native cleanup',90);await ended
 report.native=JSON.parse(await fs.readFile(path.join(nativeOutput,'report.json')));assert.ok(report.native.passed&&report.native.ownedSimulatorStopped&&report.native.originalDatabasesRetained)
 const token=(await post(settings.ports.im_api,'/auth/get_admin_token',{secret:credentials.openim,userID:'imAdmin'})).token
 let rows=[]
 await wait(async()=>{const pulled=await post(settings.ports.im_api,'/msg/pull_msg_by_seq',{userID:actor.userID,seqRanges:[{conversationID,begin:1,end:64,num:64}]},token);rows=(pulled.msgs?.[conversationID]?.Msgs??[]).filter(row=>row.contentType===110&&Number(row.seq)>baselineSeq);return rows.length===7},'server stored seven messages')
 const encrypted=rows.map(row=>{assert.equal(row.contentType,110);const content=Buffer.from(row.content,'base64').toString('utf8');for(const text of messages)assert.ok(!content.includes(text));const outer=JSON.parse(content);const envelope=JSON.parse(outer.data);for(const text of messages)assert.ok(!Buffer.from(envelope.ct,'base64').includes(Buffer.from(text)));assert.equal(envelope.e2ee,1);assert.equal(envelope.g,conversationID);assert.ok(Buffer.from(envelope.ct,'base64').length>0);return{clientMsgID:row.clientMsgID,sender:row.sendID,ciphertextBytes:Buffer.from(envelope.ct,'base64').length}})
 assert.equal(new Set(encrypted.map(x=>x.clientMsgID)).size,7);assert.equal(encrypted.filter(x=>x.sender===nativeActor.userID).length,3)
 report.wire={sevenDistinctEncryptedMessages:true,plaintextMarkersAbsentInServerContentAndCiphertext:true,auditAsOwner:true,absenceMessageAcceptedBeforeReinvite:true,nativeMessages:3,webMessages:4,ciphertextBytes:encrypted.map(x=>x.ciphertextBytes)}
 assert.equal(report.unexpectedOrigins.length,0);report.success=true;phase('server-ciphertext-confirmed')
}catch(error){await fs.writeFile(path.join(output,'error.private.txt'),String(error.stack));report.failure={phase:report.phases.at(-1),type:error.name,message:error.code==='ERR_ASSERTION'?'Native/Web acceptance assertion failed':String(error.message).slice(0,160)};if(page){try{await page.screenshot(path.join(output,'failure.private.png'));await fs.writeFile(path.join(output,'failure-page.private.txt'),await page.evaluate('document.body.innerText'))}catch{}}}
finally{
 if(child&&childExit===undefined){child.kill('SIGTERM');await Promise.race([ended,delay(70000)]);if(childExit===undefined){child.kill('SIGKILL');await ended;report.forcedRunnerKill=true}}
 if(page)await page.stop();if(runnerLog)await runnerLog.close()
 server.closeAllConnections();await new Promise(resolve=>server.close(resolve))
 if(!report.native){try{report.native=JSON.parse(await fs.readFile(path.join(nativeOutput,'report.json')))}catch{}}
 await fs.writeFile(path.join(output,'caught-exceptions.private.json'),JSON.stringify(caughtExceptions,null,2));report.caughtExceptionCount=caughtExceptions.length
 report.ownedBrowserStopped=true;await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');console.log('Native/Web report:',path.join(output,'report.json'))
}
process.exitCode=report.success?0:1
