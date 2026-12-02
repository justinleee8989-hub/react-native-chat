import sqlite3InitModule from '/assets/modules/xim-e2ee/web/vendor/sqlite3.mjs'
import * as mls from '/assets/modules/xim-e2ee/web/vendor/xim_e2ee.js'
import { initializeMlsWorkerModules } from '/assets/features/im/infrastructure/e2ee/web/worker-modules.js'
import { accept,join,stage } from '/qa/group-fixture.mjs'
import { outgoing,outgoingInput,receive,receiveInput,recordHash,equal } from '/qa/message-fixture.mjs'
import { activate,openFixture,onePackage,peerAccount } from '/qa/session-fixture.mjs'
let modules,local,remote,evidence,quotaReceive
const assert=(v,m)=>{if(!v)throw new Error(m)}
const plain=id=>new TextEncoder().encode(JSON.stringify({id,text:'q'.repeat(900000)}))
self.onmessage=async({data})=>{
 try {
  if(!modules)modules=await initializeMlsWorkerModules(()=>sqlite3InitModule({locateFile:()=>'/assets/modules/xim-e2ee/web/vendor/sqlite3.wasm'}),mls,new AbortController().signal)
  let result
  if(data.action==='seed'){
   const account={baseURL:'https://e2ee-opfs-qa.invalid',userID:'qa-'+crypto.randomUUID().replaceAll('-',''),deviceID:'opfs-qa'}
   const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
   local=await openFixture(modules,account,key,true);remote=await openFixture(modules,peerAccount(account),key,true)
   const own=await activate(local),peer=await activate(remote)
   const initial=await stage(local,peer.device,await onePackage(remote));await accept(local,initial);await join(remote,initial,[own.device,peer.device])
   const id='qa-real-quota';const bytes=plain(id)
   try{await outgoing(remote,await outgoingInput(remote,'enqueue',bytes,id))}finally{bytes.fill(0)}
   const wire=await outgoing(remote,await outgoingInput(remote,'encrypt',undefined,id))
   const selected=await receiveInput(local,peer.device.userId,wire,id)
   await remote.close();remote=undefined
   evidence={account,key,id,wire:Array.from(wire),peer:peer.device.userId,snapshot:await local.snapshotHash(),address:selected.address.key}
   result={evidence};await local.close();local=undefined
  }else if(data.action==='open'){
   evidence=data.evidence;local=await openFixture(modules,evidence.account,evidence.key,false)
   assert(await local.snapshotHash()===evidence.snapshot,'Seed snapshot changed before quota test');quotaReceive=await receiveInput(local,evidence.peer,Uint8Array.from(evidence.wire),evidence.id);result={opened:true}
  }else if(data.action==='probe'){
   const root=await navigator.storage.getDirectory();const file=await root.getFileHandle('qa-quota-canary',{create:true});const handle=await file.createSyncAccessHandle()
   let name
   try{handle.write(new Uint8Array(8*1024*1024));handle.flush()}catch(error){name=error?.name}finally{handle.close()}
   await root.removeEntry('qa-quota-canary')
   assert(name==='QuotaExceededError','Browser quota ceiling was not enforced');result={errorName:name}
  }else if(data.action==='fail'){
   let failure
   try{await receive(local,quotaReceive)}catch(error){failure=error?.name??'Error'}
   assert(failure,'Quota-constrained product receive unexpectedly committed')
   let readable=false
   try{readable=await local.snapshotHash()===evidence.snapshot}catch{}
   result={rejected:true,errorName:failure,sameSessionReadable:readable,durableStateVerifiedAfterRestart:false}
   try{await local.close()}catch{result.closeNeedsWorkerTermination=true};local=undefined
  }else if(data.action==='retry'){
   evidence=data.evidence;local=await openFixture(modules,evidence.account,evidence.key,false)
   assert(await local.snapshotHash()===evidence.snapshot,'Failed receive changed snapshot across worker restart');await recordHash(local,evidence.address,false)
   const selected=await receiveInput(local,evidence.peer,Uint8Array.from(evidence.wire),evidence.id)
   const bytes=await receive(local,selected),expected=plain(evidence.id)
   try{assert(equal(bytes,expected),'Retried plaintext differs')}finally{bytes.fill(0);expected.fill(0)}
   const first=await local.snapshotHash(),record=await recordHash(local,evidence.address,true)
   const again=await receive(local,selected);again.fill(0)
   assert(await local.snapshotHash()===first&&await recordHash(local,evidence.address,true)===record,'Duplicate retry changed durable state')
   await local.close();local=undefined;result={sameCiphertextRecovered:true,duplicateStable:true,workerRestarted:true,preRetrySnapshotUnchanged:true,preRetryMessageAbsent:true}
  }else throw new Error('Unknown quota action')
  postMessage({ok:true,result})
 }catch(error){postMessage({ok:false,stage:data.action,name:error?.name??'Error',message:String(error?.message).slice(0,160)})}
}
