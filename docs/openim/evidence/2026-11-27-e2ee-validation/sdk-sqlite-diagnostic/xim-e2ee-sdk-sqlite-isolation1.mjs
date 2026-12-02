
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
process.umask(0o077)
const base='/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127'
const sdk='/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/react-native-chat/example/public'
const output=await fs.mkdtemp(path.join(base,'sdk-sqlite-isolation-'))
const report={passed:false,scope:'Actual unmodified SDK SQLite worker/IndexedDB; separate synthetic storage with no E2EE accounts, Go SDK or network sends',batches:[]}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const originalModule=await fs.readFile(path.join(sdk,'openim-sdk/index.es.js'))
const moduleBytes=Buffer.concat([originalModule,Buffer.from('\ninitDatabaseAPI(false);\n')])
report.sdk={moduleSha256:digest(originalModule),workerSha256:digest(await fs.readFile(path.join(sdk,'openim-sdk/worker.js'))),sqlWasmSha256:digest(await fs.readFile(path.join(sdk,'sql-wasm.wasm'))),qaOnlyChange:'Append existing initDatabaseAPI(false) entry; worker and SQL Wasm unchanged'}
const entry="\nimport '/openim-sdk/index.es.js'\nlet inserted=0\nconst conversation='si_owned_sqlite_diagnostic'\nfunction check(value, operation) {\n const reply=typeof value==='string'?JSON.parse(value):value\n if(reply.errCode!==0){\n  const error=new Error('SDK database operation rejected')\n  error.code=reply.errCode\n  globalThis.businessQAStage=operation\n  const text=typeof reply.errMsg==='string'?reply.errMsg:''\n  globalThis.sqliteFailure={operation,code:reply.errCode,inserted,category:/no record updated/i.test(text)?'no-record-updated':/unique constraint/i.test(text)?'unique-constraint':/disk.*full|quota/i.test(text)?'storage-full':/memory|allocation/i.test(text)?'memory':/malformed|corrupt/i.test(text)?'corrupt':/lock|busy/i.test(text)?'locked':'other'}\n  throw error\n }\n return reply\n}\nglobalThis.businessQA={\n async start(){\n  await setSqlWasmPath('/sql-wasm.wasm')\n  check(await initDB('synthetic_sqlite_stress','owned_'),'initDB')\n  check(await getMessageListNoTime(conversation,1,false),'create-message-table')\n  const rows=JSON.parse(await exec(`SELECT count(*) FROM chat_logs_${conversation}`))\n  inserted=rows[0].values[0][0]\n  return {rows:inserted,isolated:crossOriginIsolated}\n },\n async batch(count){\n  for(let n=0;n<count;n++){\n   const index=inserted,id=index.toString(16).padStart(32,'0')\n   const content=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(3072))))\n   const row={clientMsgID:id,serverMsgID:'',sendID:'owned_a',recvID:'owned_b',senderPlatformID:5,senderNickname:'Synthetic',senderFaceURL:'',sessionType:1,msgFrom:100,contentType:110,content,isRead:0,status:1,seq:0,sendTime:1700000000000+index,createTime:1700000000000+index,attachedInfo:'',ex:'',localEx:'',isReact:0,isExternalExtensions:0,msgFirstModifyTime:0}\n   check(await insertMessage(conversation,JSON.stringify(row)),'insertMessage')\n   check(await updateMessageTimeAndStatus(conversation,id,id,1700000000000+index,2),'updateMessageTimeAndStatus')\n   check(await updateMessage(conversation,id,JSON.stringify({seq:index+1})),'updateMessage')\n   inserted++\n  }\n  const pages=JSON.parse(await exec('PRAGMA page_count'))[0].values[0][0]\n  return {inserted,pages,pageSize:8192}\n },\n async verify(){\n  const integrity=JSON.parse(await exec('PRAGMA integrity_check'))[0].values\n  const counts=JSON.parse(await exec(`SELECT count(*), min(seq), max(seq) FROM chat_logs_${conversation}`))[0].values[0]\n  return {integrity,counts,failure:globalThis.sqliteFailure??null}\n },\n async demonstrateZeroRowCode(){\n  const result=JSON.parse(await updateMessageTimeAndStatus(conversation,'0'.repeat(32),'0'.repeat(32),1700000000000,2))\n  return {code:result.errCode,category:/no record updated/.test(result.errMsg)?'no-record-updated':'other'}\n },\n async diagnostics(){return {failure:globalThis.sqliteFailure??null,inserted}}\n}\n"
let port
const server=http.createServer(async(req,res)=>{
 try{
  if(req.headers.host!=='127.0.0.1:'+port||req.method!=='GET'){res.writeHead(403);res.end();return}
  const url=new URL(req.url,'http://127.0.0.1:'+port)
  let bytes,type='text/javascript'
  if(url.pathname==='/'){type='text/html';bytes=Buffer.from('<!doctype html><script type="module" src="/entry.js"></script>')}
  else if(url.pathname==='/entry.js')bytes=Buffer.from(entry)
  else if(url.pathname==='/openim-sdk/index.es.js')bytes=moduleBytes
  else if(['/openim-sdk/worker.js','/openim-sdk/worker-legacy.js','/sql-wasm.wasm'].includes(url.pathname)){bytes=await fs.readFile(path.join(sdk,url.pathname));if(url.pathname.endsWith('.wasm'))type='application/wasm'}
  else{res.writeHead(404);res.end();return}
  res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});res.end(bytes)
 }catch{res.destroy()}
})
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
port=server.address().port
const origin='http://127.0.0.1:'+port
const ownedBrowsers=new Set()
async function browser(name) {
  const profile = path.join(output, name + '-profile')
  await fs.mkdir(profile,{recursive:true})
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
    const result = await evaluate(`businessQA[${JSON.stringify(method)}](...${JSON.stringify(args)}).then(value=>({ok:true,value}),error=>({ok:false,type:['Error','TypeError','RangeError','WebEngineError','AbortError'].includes(error?.name)?error.name:'Error',code:Number.isInteger(error?.code??error?.errCode)&&(error.code??error.errCode)>=0&&(error.code??error.errCode)<=0xffffffff?(error.code??error.errCode):undefined,stage:globalThis.businessQAStage,stack:typeof error?.stack==='string'?error.stack.split('\\n').slice(1,8).filter(line=>line.trim().startsWith('at ')).map(line=>line.slice(0,300)):[],tag:['Storage','Identity','Group','GroupRetired','GroupRejoining','GroupStateCorrupt','KeyPackage','Welcome','Message','MessageRejected'].includes(error?.tag)?error.tag:undefined}))`)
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

let client
try{
 client=await browser('storage')
 assert.deepEqual(await client.call('start'),{rows:0,isolated:true})
 for(let index=0;index<10000;index+=100){
  const started=performance.now();const batch=await client.call('batch',100)
  assert.equal(batch.inserted,index+100)
  report.batches.push({...batch,elapsedMs:performance.now()-started})
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n')
  if((index+100)%1000===0)console.log('SDK SQLite synthetic rows:',index+100)
 }
 report.before=await client.call('verify');assert.deepEqual(report.before.counts,[10000,1,10000]);assert.deepEqual(report.before.integrity,[['ok']])
 report.zeroRowUpdate=await client.call('demonstrateZeroRowCode');assert.deepEqual(report.zeroRowUpdate,{code:10001,category:'no-record-updated'})
 await client.stop();client=await browser('storage')
 assert.deepEqual(await client.call('start'),{rows:10000,isolated:true})
 report.reopened=await client.call('verify');assert.deepEqual(report.reopened,report.before)
 report.passed=true
}catch(error){report.failure={name:error.name,message:error.message};process.exitCode=1}
finally{
 if(client){try{report.diagnostic=await client.call('diagnostics')}catch{report.diagnostic={unavailable:true}}}
 for(const browser of [...ownedBrowsers])await browser.stop()
 await new Promise(resolve=>server.close(resolve))
 report.ownedBrowsersStopped=true
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n')
 console.log('SDK isolated storage result:',JSON.stringify({output,passed:report.passed}))
}
