import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execFileAsync=promisify(execFile)
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { openUI } from './xim-e2ee-ui-browser.mjs'
process.umask(0o077)
const base='/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127'
const root=path.join(base,'business-stack')
const settings=JSON.parse(await fs.readFile(path.join(root,'endpoints.json')))
const nativeActor=JSON.parse(await fs.readFile(path.join(root,'ios-archive5-actor.json')))
const actor=JSON.parse(await fs.readFile(path.join(root,'native-chat-peer-actor.json')))
const credentials=JSON.parse(await fs.readFile(path.join(root,'credentials.json')))
const build=JSON.parse(await fs.readFile(path.join(base,'protected-ui-build-12.json')))
assert.equal(settings.project,'xim-e2ee-qa-20261127');assert.equal(build.releaseE2EEActivationChanged,false)
assert.equal(actor.pending,false);assert.equal(nativeActor.pending,false)
const output=await fs.mkdtemp(path.join(root,'native-chat-ui-'));const nativeOutput=path.join(output,'ios')
const report={success:false,phases:[],physicalDevice:false,releaseGateChanged:false,unexpectedOrigins:[],limits:['Actual iOS simulator and Web main UI over isolated real SDK services; synthetic messages only','Server ciphertext envelope and limited unique plaintext marker checks are not a comprehensive leakage audit']}
const messages=Array.from({length:4},(_,i)=>'XIMQA'+randomBytes(8).toString('hex')+'M'+i)
const controlToken=randomBytes(32).toString('hex');let conversationID;let webReceived=false;let complete=false;let nativeReady=false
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
const profile=path.join(output,'web-profile');await fs.cp(path.join(root,'native-chat-ui-EYgONJ/web-profile'),profile,{recursive:true,force:false,errorOnExist:true});let page;let child;let ended;let childExit;let runnerLog
const wait=async(check,label,seconds=120)=>{const end=Date.now()+seconds*1000;while(!(await check())){assert.ok(Date.now()<end,'Timed out: '+label);assert.ok(childExit===undefined||childExit===0,'Native runner exited before '+label);await delay(500)}}
async function post(port,route,body,token){const res=await fetch('http://127.0.0.1:'+port+route,{method:'POST',headers:{'Content-Type':'application/json',operationID:'owned-native-chat-'+randomBytes(6).toString('hex'),...(token?{token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const value=await res.json();assert.equal(value.errCode,0,'Owned read endpoint failed: '+route);return value.data}
const sha=async file=>createHash('sha256').update(await fs.readFile(file)).digest('hex')
try{
 report.harness={driver:await sha(new URL(import.meta.url)),nativeArtifact:await sha(path.join(base,'ios-reset-resume-20261128/artifact.json')),webBuild:await sha(path.join(base,'protected-ui-build-12.json'))}
 page=await openUI({profile,onRequest:requests});await page.navigate(origin+'/')
 await page.wait("location.pathname.includes('chats')||location.pathname.includes('/auth/login')",'initial route')
 if(await page.evaluate("location.pathname.includes('/auth/login')")){
  report.initialPeerSignInRequired=true
  await page.field(['Email','邮箱账号'],actor.email);await page.field(['Password','密码'],actor.password);await page.button(['Sign in','登录'],'sign in original peer')
 }
 await page.wait("location.pathname.includes('chats')&&!document.querySelector('input[type=\"password\"]')",'preserved peer session')
 await page.navigate(origin+'/chats/settings?section=security');await page.button(['End-to-end encryption','端到端加密'],'encryption settings')
 await page.wait(page.text(['This device is registered for end-to-end encryption.','此设备已登记，可用于端到端加密。']),'original peer remains registered')
 phase('web-peer-enrolled')
 await page.navigate(origin+'/chats/people/'+encodeURIComponent(nativeActor.userID));await page.button(['Message','发消息'],'open original native peer')
 await page.wait("location.pathname.startsWith('/chats/si_')",'direct chat route');conversationID=await page.evaluate('decodeURIComponent(location.pathname.split("/").at(-1))')
 assert.equal(conversationID,'si_'+[actor.userID,nativeActor.userID].sort().join('_'))
 const auditToken=(await post(settings.ports.im_api,'/auth/get_admin_token',{secret:credentials.openim,userID:'imAdmin'})).token
 const priorWire=await post(settings.ports.im_api,'/msg/pull_msg_by_seq',{userID:nativeActor.userID,seqRanges:[{conversationID,begin:1,end:32,num:32}]},auditToken)
 const priorRows=priorWire.msgs?.[conversationID]?.Msgs??[]
 const baselineSeq=Math.max(0,...priorRows.map(row=>Number(row.seq)))
 report.baselineEncryptedMessageCount=priorRows.filter(row=>row.contentType===110).length
 await fs.writeFile(path.join(output,'synthetic-messages.private.json'),JSON.stringify({messages,conversationID,baselineSeq}))
 runnerLog=await fs.open(path.join(output,'runner.private.log'),'wx',0o600)
 child=spawn('python3',['/private/tmp/xim-e2ee-ios-chat-runner5.py'],{env:{...process.env,XIM_QA_NATIVE_OUTPUT:nativeOutput,XIM_QA_CONTROL_URL:origin,XIM_QA_CONTROL_TOKEN:controlToken},stdio:['ignore',runnerLog.fd,runnerLog.fd]})
 ended=new Promise(resolve=>child.once('exit',(code)=>{childExit=code;resolve()}))
 await wait(()=>nativeReady,'native active',360)
 const send=async text=>{await page.field(['Message','消息'],text);await page.button(['send','Send','发送'],'send encrypted text');await page.wait(`document.body.innerText.includes(${JSON.stringify(text)})&&!Array.from(document.querySelectorAll('textarea')).some(e=>e.value===${JSON.stringify(text)})`,'sent visible and composer cleared')}
 const receive=async text=>page.wait(`document.body.innerText.includes(${JSON.stringify(text)})`,'peer plaintext rendered',150000)
 await send(messages[0]);phase('web-sent-first')
 await receive(messages[1]);webReceived=true;phase('web-received-native-reply')
 await receive(messages[2]);phase('web-received-native-after-reopen')
 await page.stop();page=undefined
 page=await openUI({profile,onRequest:requests});await page.navigate(origin+'/chats/'+encodeURIComponent(conversationID))
 await page.wait("!!document.querySelector('input[type=\"password\"]')||!!document.querySelector('textarea[aria-label=\"Message\"],textarea[aria-label=\"消息\"]')",'reopen rendered login or composer')
 if(await page.evaluate("!!document.querySelector('input[type=\"password\"]')")){
  report.peerSignInRequiredAfterProcessRestart=true
  await page.field(['Email','邮箱账号'],actor.email);await page.field(['Password','密码'],actor.password);await page.button(['Sign in','登录'],'same peer login after reopen')
  await page.wait("location.pathname.includes('chats')&&!document.querySelector('input[type=\"password\"]')",'reopened peer session')
  await page.navigate(origin+'/chats/'+encodeURIComponent(conversationID))
 }
 for(const message of messages.slice(0,3))await receive(message)
 phase('web-history-after-process-reopen');await send(messages[3])
 await wait(()=>complete,'native final receipt',150);await wait(()=>childExit!==undefined,'native cleanup',90);await ended
 report.native=JSON.parse(await fs.readFile(path.join(nativeOutput,'report.json')));assert.ok(report.native.passed&&report.native.ownedSimulatorStopped&&report.native.originalDatabasesRetained)
 const token=(await post(settings.ports.im_api,'/auth/get_admin_token',{secret:credentials.openim,userID:'imAdmin'})).token
 let rows=[]
 await wait(async()=>{const pulled=await post(settings.ports.im_api,'/msg/pull_msg_by_seq',{userID:nativeActor.userID,seqRanges:[{conversationID,begin:1,end:32,num:32}]},token);rows=(pulled.msgs?.[conversationID]?.Msgs??[]).filter(row=>row.contentType===110&&Number(row.seq)>baselineSeq);return rows.length===4},'server stored four messages')
 const encrypted=rows.map(row=>{assert.equal(row.contentType,110);const content=Buffer.from(row.content,'base64').toString('utf8');for(const text of messages)assert.ok(!content.includes(text));const outer=JSON.parse(content);const envelope=JSON.parse(outer.data);assert.equal(envelope.e2ee,1);assert.equal(envelope.g,conversationID);assert.ok(Buffer.from(envelope.ct,'base64').length>0);return{clientMsgID:row.clientMsgID,sender:row.sendID,ciphertextBytes:Buffer.from(envelope.ct,'base64').length}})
 assert.equal(new Set(encrypted.map(x=>x.clientMsgID)).size,4);assert.equal(encrypted.filter(x=>x.sender===nativeActor.userID).length,2)
 report.wire={fourDistinctEncryptedMessages:true,plaintextMarkersAbsentInServerContent:true,nativeMessages:2,webMessages:2,ciphertextBytes:encrypted.map(x=>x.ciphertextBytes)}
 assert.equal(report.unexpectedOrigins.length,0);report.success=true;phase('server-ciphertext-confirmed')
}catch(error){await fs.writeFile(path.join(output,'error.private.txt'),String(error.stack));report.failure={phase:report.phases.at(-1),type:error.name,message:error.code==='ERR_ASSERTION'?'Native/Web acceptance assertion failed':String(error.message).slice(0,160)};if(page){try{await page.screenshot(path.join(output,'failure.private.png'));await fs.writeFile(path.join(output,'failure-page.private.txt'),await page.evaluate('document.body.innerText'))}catch{}}}
finally{
 if(child&&childExit===undefined){child.kill('SIGTERM');await Promise.race([ended,delay(70000)]);if(childExit===undefined){child.kill('SIGKILL');await ended;report.forcedRunnerKill=true}}
 if(page)await page.stop();if(runnerLog)await runnerLog.close()
 server.closeAllConnections();await new Promise(resolve=>server.close(resolve))
 if(!report.native){try{report.native=JSON.parse(await fs.readFile(path.join(nativeOutput,'report.json')))}catch{}}
 report.ownedBrowserStopped=true;await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');console.log('Native/Web report:',path.join(output,'report.json'))
}
process.exitCode=report.success?0:1
