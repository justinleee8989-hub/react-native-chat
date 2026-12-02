import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

process.umask(0o077)
const output=await fs.mkdtemp('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/opfs-real-quota-')
const root='/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/react-native-chat/example'
const {createHandler}=createRequire(import.meta.url)(path.join(root,'scripts/serve-e2ee-opfs-qa.cjs'))
const profile=path.join(output,'profile');await fs.mkdir(profile)
const previous=undefined,phase='quota'
const report={passed:false,limits:['Owned Chrome origin quota override, not a full host disk or physical power loss']}
let handler
const server=http.createServer((req,res)=>{
 if(req.method==='GET' && req.headers.host==='127.0.0.1:'+server.address().port && req.url==='/interop') {
  res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; base-uri 'none'"})
  res.end('<!doctype html><title>XIM isolated native/WASM interop</title><p>Native/WASM interop QA</p>')
 } else if(req.method==='GET'&&req.headers.host==='127.0.0.1:'+server.address().port&&req.url==='/quota-worker.mjs'){
  res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});fs.readFile('/private/tmp/xim-e2ee-quota-worker-2.mjs').then(bytes=>res.end(bytes),()=>res.destroy())
 } else if(handler) void handler(req,res)
 else {res.writeHead(503);res.end()}
})
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(previous?.port??0,'127.0.0.1',resolve)})
const port=server.address().port
const origin='http://127.0.0.1:'+port
handler=await createHandler({assets:path.join(root,'public/xim-e2ee/v9'),port})
for(const [url,name] of [['/qa/manifest.json','qa-manifest'],['/assets/manifest.json','assets-manifest']]) {
 const response=await fetch('http://127.0.0.1:'+port+url);assert.ok(response.ok)
 await fs.writeFile(path.join(output,phase+'-'+name+'.json'),await response.text())
}
await fs.rm(path.join(profile,'DevToolsActivePort'),{force:true})
const chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',[
 '--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions',
 '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'
],{stdio:['ignore','ignore','ignore']})
let exited=false;const ended=once(chrome,'exit').then(()=>{exited=true});let socket
const pending=new Map();let nextID=0;const events=[]
const rpc=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
 const id=++nextID;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout: '+method))},240000)
 pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))
})
try {
 let active
 for(let attempt=0;attempt<100;attempt++) {
  if(exited) throw new Error('Owned browser exited')
  try {active=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split('\n');break} catch {}
  await delay(100)
 }
 assert.ok(active)
 socket=new WebSocket('ws://127.0.0.1:'+active[0]+active[1])
 const connection=new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
 socket.addEventListener('message',event=>{
  const value=JSON.parse(event.data)
  if(value.id) {const wait=pending.get(value.id);if(!wait)return;pending.delete(value.id);clearTimeout(wait.timer);value.error?wait.reject(new Error(value.error.message)):wait.resolve(value.result)}
  else if(value.method==='Runtime.exceptionThrown') events.push({kind:value.method,text:value.params.exceptionDetails.text})
 })
 await connection
 await fs.writeFile(path.join(output,phase+'-browser.json'),JSON.stringify(await rpc('Browser.getVersion'),null,2)+'\n')
 const {targetId}=await rpc('Target.createTarget',{url:'about:blank'})
 const {sessionId}=await rpc('Target.attachToTarget',{targetId,flatten:true})
 await rpc('Runtime.enable',{},sessionId);await rpc('Page.enable',{},sessionId)
 await rpc('Page.navigate',{url:'http://127.0.0.1:'+port+'/interop'},sessionId);await delay(500)
 const evaluate=async expression=>{const r=await rpc('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);assert.ok(!r.exceptionDetails,'Quota page evaluation failed');return r.result.value}
 await evaluate(`globalThis.makeQuotaWorker=()=>{const w=new Worker('/quota-worker.mjs',{type:'module'});return {worker:w,call:input=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Quota worker timeout')),120000);w.onmessage=e=>{clearTimeout(timer);resolve(e.data)};w.onerror=()=>{clearTimeout(timer);reject(new Error('Quota worker error'))};w.postMessage(input)})}};globalThis.quotaWorker=makeQuotaWorker();true`)
 const seed=await evaluate(`quotaWorker.call({action:'seed'}).then(v=>{if(v.ok){globalThis.quotaEvidence=v.result.evidence;return {ok:true,snapshot:quotaEvidence.snapshot}}return v})`)
 assert.equal(seed.ok,true,JSON.stringify(seed));report.seed={snapshot:seed.snapshot}
 assert.equal((await evaluate(`quotaWorker.call({action:'open',evidence:quotaEvidence})`)).ok,true)
 const usage=await rpc('Storage.getUsageAndQuota',{origin},sessionId);report.initialUsage=usage.usage
 await rpc('Storage.overrideQuotaForOrigin',{origin,quotaSize:usage.usage+65536},sessionId)
 report.quota=await rpc('Storage.getUsageAndQuota',{origin},sessionId)
 report.probe=await evaluate(`quotaWorker.call({action:'probe'})`);assert.equal(report.probe.ok,true,JSON.stringify(report.probe))
 report.failedReceive=await evaluate(`quotaWorker.call({action:'fail'})`);assert.equal(report.failedReceive.ok,true,JSON.stringify(report.failedReceive))
 await evaluate(`quotaWorker.worker.terminate();quotaWorker=makeQuotaWorker();true`)
 await rpc('Storage.overrideQuotaForOrigin',{origin,quotaSize:128*1024*1024},sessionId)
 report.retry=await evaluate(`quotaWorker.call({action:'retry',evidence:quotaEvidence})`);assert.equal(report.retry.ok,true,JSON.stringify(report.retry))
 await evaluate(`quotaWorker.worker.terminate();quotaEvidence=undefined;true`)
 assert.equal(events.length,0);report.passed=true
} catch(error){report.failure=String(error.message).slice(0,500);process.exitCode=1
} finally {
 if(socket?.readyState===WebSocket.OPEN) {try{await rpc('Browser.close')}catch{};socket.close()}
 for(const value of pending.values()){clearTimeout(value.timer);value.reject(new Error('Owned browser closing'))}pending.clear()
 if(!exited){chrome.kill('SIGTERM');await Promise.race([ended,delay(10000)]);if(!exited){chrome.kill('SIGKILL');await ended}}
 await new Promise(resolve=>server.close(resolve))
 console.log('Owned browser and QA server stopped')
}

report.ownedBrowserStopped=exited;await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,output}))
