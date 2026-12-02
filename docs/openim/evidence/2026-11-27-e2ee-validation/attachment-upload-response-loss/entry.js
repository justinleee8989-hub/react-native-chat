import { createWebProductSession } from '/qa-modules/features/im/infrastructure/e2ee/web/product-session.js'
import { encryptedWebCiphertext } from '/qa-modules/features/im/infrastructure/e2ee/web/message-envelope.js'
import { requestE2EE } from '/qa-modules/features/im/infrastructure/e2ee/api-transport.js'
import { downloadOwnedHistoryCiphertext } from '/qa-modules/features/im/infrastructure/e2ee/history-transfer.web.js'

let product
let sdk
let identity
let auth
let current = true
let packageObservation
let qaRecovery
let updateGate
let commitLoss
let initialGate
const received = new Map()
const sentWires = new Map()
const errors = []
const assert = (value, message) => { if (!value) throw new Error(message) }
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
async function wait(predicate, message, timeout = 30000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return
    await delay(100)
  }
  throw new Error(message)
}
const requestDiagnostics=[]
const originalFetch=globalThis.fetch
globalThis.fetch=async(input,init)=>{
 const pathname=typeof input==='string'?new URL(input,location.href).pathname:''
 if(!pathname.startsWith('/e2ee/'))return originalFetch.call(globalThis,input,init)
 const row={path:pathname,start:performance.now()};requestDiagnostics.push(row)
 try {const response=await originalFetch.call(globalThis,input,init);row.http=response.status;const body=await response.clone().json();row.code=body.errCode;return response}
 catch(error){row.error=error?.name;throw error}
 finally{row.elapsedMs=Math.round(performance.now()-row.start);delete row.start}
}
globalThis.businessQADiagnostics=requestDiagnostics
globalThis.businessQA = {
  async start(input) {
    assert(!sdk && !product, 'QA client already started')
    await wait(() => globalThis.OpenIMWebSDK, 'OpenIM SDK loader did not start')
    const { getSDK, SdkEvent } = globalThis.OpenIMWebSDK
    sdk = getSDK({ coreWasmPath: '/openim.wasm', sqlWasmPath: '/sql-wasm.wasm', debug: false })
    identity = input.session.userID
    auth = { session: input.session, baseURL: input.chatURL, current: () => current }
    product = createWebProductSession(auth, async () => sdk, 'XIM', input.apiURL)
    for (const name of ['onRecvNewMessage', 'onRecvNewMessages', 'onRecvOfflineNewMessage', 'onRecvOfflineNewMessages']) {
      const eventName = SdkEvent[name[0].toUpperCase() + name.slice(1)]
      if (typeof eventName !== 'string') continue
      sdk.on(eventName, event => {
        if (!current) return
        product.events.deliver(name, event.data, value => {
          for (const message of Array.isArray(value) ? value : [value]) {
            if (message.encryptedUnavailable) errors.push({ phase: 'receive', type: 'UnavailableProjection', messageID: message.clientMsgID })
            received.set(message.clientMsgID, message)
          }
        })
      })
    }
    await sdk.login({ userID: identity, token: input.session.imToken, platformID: 5, apiAddr: input.apiURL, wsAddr: input.wsURL, logLevel: 1, isLogStandardOutput: false })
    assert((await sdk.getSelfUserInfo()).data.userID === identity, 'OpenIM account mismatch')
    document.getElementById('status').textContent = 'Synthetic account connected'
    return { isolated: crossOriginIsolated, signedIn: true }
  },
  async enroll() {
    globalThis.businessQAStage = 'enrollment-status'
    const status = await product.actions.status()
    assert(status.kind === 'setup', 'Fresh QA account was not empty')
    globalThis.businessQAStage = 'enrollment-setup'
    await product.setup()
    globalThis.businessQAStage = 'enrollment-prepare'
    const draft = await product.actions.prepare()
    try {
      qaRecovery=draft.code.slice()
      assert(draft.code.byteLength > 0, 'Recovery code was not generated')
    globalThis.businessQAStage = 'enrollment-acknowledge'
      await product.actions.acknowledgeRecoveryCode(draft.metadata.account.accountPublic, draft.metadata.account.keyVersion)
    } finally { draft.code.fill(0) }
    globalThis.businessQAStage = 'enrollment-publish'
    await product.actions.publish()
    const result = await product.actions.status()
    return { kind: result.kind, enrollment: result.enrollment, deviceID: result.deviceID }
  },
  async observeAttachmentUploads(loseFirst) {
    const original=sdk.uploadFile.bind(sdk),rows=[];globalThis.qaAttachmentUploads=rows
    sdk.uploadFile=async(input)=>{
      const bytes=new Uint8Array(await input.file.arrayBuffer())
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(v=>v.toString(16).padStart(2,'0')).join('')
      const row={name:input.name,uuid:input.uuid,size:bytes.length,sha256:hash};rows.push(row);bytes.fill(0)
      const result=await original(input);row.accepted=typeof result?.data?.url==='string'
      if(loseFirst&&rows.length===1){row.responseDropped=true;throw new TypeError('Synthetic upload receipt loss')}
      return result
    }
    return {installed:true}
  },
  async sendAttachmentWithLostReceipt(peer,marker) {
    const conversation=(await sdk.getOneConversation({sourceID:peer,sessionType:1})).data
    const bytes=new TextEncoder().encode(marker.repeat(6000)),size=bytes.length
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(v=>v.toString(16).padStart(2,'0')).join('')
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));bytes.fill(0)
    const draft=product.messages.media({type:'file',uri:url,name:'synthetic-qa.bin',mimeType:'application/octet-stream'})
    let failed=false
    try{await product.chat.send(draft,conversation)}catch(error){assert(error instanceof TypeError&&error.message==='Synthetic upload receipt loss','Unexpected attachment send error');failed=true}
    finally{URL.revokeObjectURL(url)}
    assert(failed,'Upload receipt was not dropped')
    const pending=await product.chat.pendingMessages(conversation);assert(pending.some(m=>m.clientMsgID===draft.clientMsgID),'Lost upload discarded pending attachment')
    const uploads=globalThis.qaAttachmentUploads;assert(uploads.length===1&&uploads[0].accepted&&uploads[0].responseDropped,'Object was not actually uploaded before response loss')
    return {messageID:draft.clientMsgID,size,sha256:digest,firstUpload:uploads[0],pending:true,sourceRevoked:true}
  },
  async retryAttachment(peer,id,first) {
    const conversation=(await sdk.getOneConversation({sourceID:peer,sessionType:1})).data
    const pending=await product.chat.pendingMessages(conversation),draft=pending.find(m=>m.clientMsgID===id)
    assert(draft?.encryptedPending&&!draft.protectedUpload,'Reopened pending attachment depended on original source')
    const sent=await product.chat.retryPending(draft,conversation);assert(sent.status===2&&sent.clientMsgID===id,'Attachment retry was not acknowledged')
    const rows=globalThis.qaAttachmentUploads;assert(rows.length===1&&rows[0].accepted,'Retry did not upload committed ciphertext')
    const row=rows[0];assert(row.sha256===first.sha256&&row.uuid===first.uuid&&row.name===first.name&&row.size===first.size,'Retry changed committed ciphertext or object identity')
    assert(!(await product.chat.pendingMessages(conversation)).some(m=>m.clientMsgID===id),'Acknowledged attachment remained pending')
    const found=(await sdk.findMessageList([{conversationID:conversation.conversationID,clientMsgIDList:[id]}])).data
    const wire=(found.findResultItems??found.searchResultItems??[]).flatMap(v=>v.messageList).find(v=>v.clientMsgID===id)
    assert(wire?.customElem&&JSON.parse(wire.customElem.data).e2ee===1&&!JSON.stringify(wire).includes('synthetic-qa.bin'),'SDK stored plaintext attachment metadata')
    return {messageID:id,acknowledged:true,ciphertextAndStorageIDUnchanged:true,pendingCleared:true}
  },
  async verifyReceivedAttachment(id,size,sha256) {
    await wait(()=>received.has(id),'Attachment did not arrive',60000)
    const message=received.get(id),media=message?.encryptedAttachment
    assert(media&&media.size===size,'Received attachment descriptor differs')
    const probe=await fetch(media.url,{redirect:'manual',credentials:'omit',cache:'no-store'});globalThis.qaObjectProbe={type:probe.type,status:probe.status}
    const binding=await product.session(),chunks=[]
    for(let offset=0;offset<size;offset+=65536)chunks.push(await binding.worker.readMedia(media,offset,Math.min(65536,size-offset)))
    const whole=new Uint8Array(size);let offset=0;for(const c of chunks){whole.set(c,offset);offset+=c.length;c.fill(0)}
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',whole))).map(v=>v.toString(16).padStart(2,'0')).join('');whole.fill(0)
    assert(digest===sha256,'Received attachment plaintext differs')
    return {decrypted:true,bytes:size,sha256Matches:true}
  },
  async packageInventory() {
    const binding=await product.session()
    const state=await requestE2EE(auth,'key_package/status',{deviceID:binding.deviceID})
    return {deviceID:binding.deviceID,remaining:state.remaining,fallbackAvailable:state.fallbackExpiresAt>0}
  },
  async drainPackages(userID,deviceID,count) {
    assert(Number.isInteger(count)&&count>0&&count<=200,'Unexpected fixture package count')
    const binding=await product.session();const seen=new Set()
    for(let i=0;i<count;i++){
      const result=await requestE2EE(auth,'key_package/claim',{deviceID:binding.deviceID,targets:[{userID,deviceID}]})
      assert(result.packages?.length===1&&!result.packages[0].lastResort,'Premature fallback or missing package')
      const value=result.packages[0].keyPackage;assert(!seen.has(value),'One-time package was returned twice');seen.add(value)
      if(i+1<count)await delay(1100)
    }
    return {consumed:seen.size,oneTimePackagesUnique:true}
  },
  async observePackageClaims() {
    assert(!packageObservation,'Observation already installed')
    const original=globalThis.fetch;packageObservation={original,claims:[]}
    globalThis.fetch=async(input,init)=>{
      const response=await original.call(globalThis,input,init)
      if(input===auth.baseURL.replace(/\/$/,'')+'/e2ee/key_package/claim'){
        const value=await response.clone().json()
        packageObservation.claims.push({code:value.errCode,lastResort:(value.data?.packages??[]).map(p=>p.lastResort)})
      }
      return response
    }
    return {observing:true}
  },
  async packageClaims() {return {claims:packageObservation.claims}},
  async directStatus(peer) {
    const binding=await product.session(),conversation='si_'+[identity,peer].sort().join('_')
    const g=await binding.worker.command({type:'conversationGeneration',conversation})
    assert(g.kind==='number','Generation unavailable')
    const r=await binding.worker.command({type:'groupStatus',id:Array.from(new TextEncoder().encode(conversation+'#'+g.value))})
    assert(r.kind==='groupStatus'&&r.value,'Direct group state unavailable')
    return {epoch:r.value.epoch,ready:r.value.ready}
  },
  async armUpdateRace() {
    assert(!updateGate&&!initialGate&&!commitLoss,'A fault gate is already active')
    const original=globalThis.fetch
    const gate={original,arrived:false,replies:[]};updateGate=gate
    globalThis.fetch=async(input,init)=>{
      const update=typeof input==='string'&&input===auth.baseURL.replace(/\/$/,'')+'/e2ee/commit/send'&&init?.method==='POST'&&JSON.parse(init.body).epoch>0
      const epoch=update?JSON.parse(init.body).epoch:undefined
      if(update&&!gate.arrived){gate.arrived=true;gate.epoch=epoch;await new Promise((resolve,reject)=>{gate.release=resolve;gate.cancel=reject});if(init.signal?.aborted)throw new DOMException('QA request expired','AbortError')}
      const response=await original.call(globalThis,input,init)
      if(update){const value=await response.clone().json();gate.replies.push({epoch,code:value.errCode,seq:value.data?.seq})}
      return response
    }
    return {armed:true}
  },
  async updateRaceState(){return {arrived:updateGate?.arrived===true,epoch:updateGate?.epoch}},
  async releaseUpdateRace(cancel=false){if(cancel)updateGate.cancel?.(new Error('QA update barrier cancelled'));else updateGate.release?.();return {released:true}},
  async finishUpdateRace(){globalThis.fetch=updateGate.original;const result={epoch:updateGate.epoch,replies:updateGate.replies};updateGate=undefined;return result},
  async rotateGroup(groupID){const binding=await product.session();await binding.conversations.conversation('sg_'+groupID).rotate();return {rotated:true}},
  async armInitialRace() {
    assert(!initialGate, 'Initial-send barrier already exists')
    const original = globalThis.fetch
    const gate = { original, arrived: false, release: undefined, cancel: undefined }
    initialGate = gate
    globalThis.fetch = async (input, init) => {
      if (typeof input === 'string' && input === auth.baseURL.replace(/\/$/, '') + '/e2ee/commit/send'
        && init?.method === 'POST' && JSON.parse(init.body).epoch === 0 && !gate.arrived) {
        gate.arrived = true
        await new Promise((resolve, reject) => { gate.release = resolve; gate.cancel = reject })
        if (init.signal?.aborted) throw new DOMException('QA request expired', 'AbortError')
      }
      return original.call(globalThis, input, init)
    }
    return { armed: true }
  },
  async initialRaceState() { return { arrived: initialGate?.arrived === true } },
  async releaseInitialRace(cancel = false) {
    const gate = initialGate
    if (!gate) return { released: false }
    globalThis.fetch = gate.original
    initialGate = undefined
    if (cancel) gate.cancel?.(new Error('QA initial-send barrier cancelled'))
    else gate.release?.()
    return { released: gate.arrived }
  },
  async status() {
    const result = await product.actions.status()
    return { kind: result.kind, enrollment: result.enrollment, deviceID: result.deviceID }
  },
  async createGroup(peer) {
    const created = (await sdk.createGroup({ groupInfo: { groupName: 'Synthetic E2EE QA', groupType: 2 }, memberUserIDs: [peer] })).data
    assert(typeof created.groupID === 'string' && created.groupID, 'Synthetic group creation failed')
    await product.chat.admitMembers(created.groupID, [peer])
    return { groupID: created.groupID }
  },
  async removeMember(groupID, peer) {
    await sdk.kickGroupMember({ groupID, userIDList: [peer], reason: 'Synthetic QA removal' })
    return { removed: true }
  },
  async armAcceptedCommitLoss() {
    assert(!commitLoss && !initialGate, 'Fault gate already active')
    const original=globalThis.fetch
    commitLoss={original,accepted:false,retries:0,body:undefined,pulledExactCommit:false,conflictingAttempts:0}
    globalThis.fetch=async (input,init)=>{
      const matches=typeof input==='string' && input===auth.baseURL.replace(/\/$/,'')+'/e2ee/commit/send' && init?.method==='POST' && JSON.parse(init.body).epoch>0
      if(matches && commitLoss.accepted && init.body===commitLoss.body) commitLoss.retries++
      if(matches && commitLoss.accepted) {
        const before=JSON.parse(commitLoss.body),after=JSON.parse(init.body)
        if(after.conversationID===before.conversationID && after.generation===before.generation && after.epoch===before.epoch && after.commit!==before.commit)commitLoss.conflictingAttempts++
      }
      const response=await original.call(globalThis,input,init)
      if(commitLoss.accepted && typeof input==='string' && input.endsWith('/e2ee/commit/pull') && response.ok) {
        const requested=JSON.parse(init.body),accepted=JSON.parse(commitLoss.body)
        const value=await response.clone().json()
        if(requested.conversationID===accepted.conversationID && requested.generation===accepted.generation && value.errCode===0 && value.data?.commits?.some(item=>item.seq===accepted.epoch && item.commit===accepted.commit))commitLoss.pulledExactCommit=true
      }
      if(matches && !commitLoss.accepted) {
        const value=await response.clone().json()
        if(response.ok && value.errCode===0) {
          commitLoss.accepted=true;commitLoss.body=init.body
          throw new TypeError('Synthetic accepted-commit response loss')
        }
      }
      return response
    }
    return {armed:true}
  },
  async inviteAgain(groupID,peer) {
    await sdk.inviteUserToGroup({groupID,userIDList:[peer],reason:'Synthetic QA rejoin'})
    try {await product.chat.admitMembers(groupID,[peer]);return {admitted:true}}
    catch {assert(commitLoss?.accepted,'Unexpected admission failure');return {acceptedResponseLost:true}}
  },
  async resumeAdmission(groupID,peer) {
    await product.chat.admitMembers(groupID,[peer]);return {resumed:true}
  },
  async finishCommitLoss() {
    assert(commitLoss?.accepted,'No accepted Commit response was lost')
    globalThis.fetch=commitLoss.original
    const result={acceptedResponseLost:true,identicalBodyRetries:commitLoss.retries,sameDraftRetried:commitLoss.failedSendRetried===true,pulledExactCommit:commitLoss.pulledExactCommit,conflictingAttempts:commitLoss.conflictingAttempts}
    commitLoss=undefined
    assert(result.sameDraftRetried && result.conflictingAttempts===0 && (result.identicalBodyRetries>=1 || result.pulledExactCommit),'Accepted Commit did not recover from identical server bytes')
    return result
  },
  async groupSnapshot(groupID) {
    const binding = await product.session()
    const conversation = 'sg_' + groupID
    const generation = await binding.worker.command({ type: 'conversationGeneration', conversation })
    assert(generation.kind === 'number', 'Group generation unavailable')
    const status = await binding.worker.command({ type: 'groupStatus', id: Array.from(new TextEncoder().encode(conversation + '#' + generation.value)) })
    assert(status.kind === 'groupStatus' && status.value, 'Group state unavailable')
    return { epoch: status.value.epoch, members: status.value.members }
  },
  async send(peer, text, group = false) {
    const conversation = (await sdk.getOneConversation({ sourceID: peer, sessionType: group ? 3 : 1 })).data
    assert(conversation.conversationID === (group ? 'sg_' + peer : 'si_' + [identity, peer].sort().join('_')), 'Unexpected conversation ID')
    const draft=product.messages.text(text)
    let sent
    try {sent=await product.chat.send(draft,conversation)}
    catch(error) {
      assert(commitLoss?.accepted && error instanceof TypeError && error.message==='Synthetic accepted-commit response loss','Unexpected send failure')
      commitLoss.failedSendRetried=true
      sent=await product.chat.send(draft,conversation)
    }
    assert(sent.textElem?.content === text, 'Sender projection differs')
    assert(sent.status === 2, 'OpenIM did not acknowledge send')
    const raw = (await sdk.findMessageList([{ conversationID: conversation.conversationID, clientMsgIDList: [sent.clientMsgID] }])).data
    const rows = (raw.findResultItems ?? raw.searchResultItems ?? []).flatMap(item => item.messageList)
    const wire = rows.find(item => item.clientMsgID === sent.clientMsgID)
    assert(wire && wire.customElem && !JSON.stringify(wire).includes(text), 'OpenIM SDK exposed synthetic message plaintext')
    const envelope = JSON.parse(wire.customElem.data)
    assert(envelope.e2ee === 1, 'Missing encrypted wire envelope')
    sentWires.set(sent.clientMsgID, structuredClone(wire))
    return { messageID: sent.clientMsgID, conversationID: conversation.conversationID, sdkCiphertextOnly: true }
  },
  async wire(messageID) {
    const wire = sentWires.get(messageID)
    assert(wire, 'Synthetic ciphertext was not recorded')
    return structuredClone(wire)
  },
  async rejectRemovedMessage(wire) {
    const envelope = JSON.parse(wire.customElem.data)
    assert(envelope.e2ee === 1 && envelope.g === 'sg_' + wire.groupID, 'Missing encrypted QA wire')
    const binding = await product.session()
    const ciphertext = encryptedWebCiphertext(envelope.g, wire.customElem)
    let workerTag
    try {
      const header = await binding.worker.command({ type: 'applicationMessageHeader', ciphertext: Array.from(ciphertext) })
      assert(header.kind === 'header' && header.value.groupId.startsWith(envelope.g + '#'), 'Removed-message header escaped its group')
      let plaintext
      try {
        plaintext = await binding.worker.receiveMessage({ groupId: header.value.groupId, messageId: wire.clientMsgID, senderUserId: wire.sendID }, ciphertext)
      } catch (error) {
        assert(['Group', 'GroupRetired', 'GroupRejoining', 'Message', 'MessageRejected'].includes(error?.tag), 'Removed-message rejection was not a cryptographic/group boundary')
        workerTag = error.tag
      } finally { plaintext?.fill(0) }
      assert(workerTag, 'Removed member decrypted a later group message without the server')
    } finally { ciphertext.fill(0) }
    try { await product.chat.receive(wire) } catch {
      return { rejected: true, workerRejected: true, workerTag }
    }
    throw new Error('Removed member projected a later group message')
  },
  async inspectRejoin(wire) {
    await wait(()=>received.has(wire.clientMsgID),'Rejoin projection did not arrive',60000)
    const projection=received.get(wire.clientMsgID)
    const result={targetUnavailable:projection?.encryptedUnavailable===true,priorUnavailable:errors.filter(item=>item.messageID!==wire.clientMsgID).length}
    if(!result.targetUnavailable)return result
    try { await product.chat.receive(structuredClone(wire));result.retrySucceeded=true }
    catch(error){
      result.retrySucceeded=false
      result.tag=typeof error?.tag==='string'?error.tag.slice(0,50):undefined
      result.code=Number.isInteger(error?.code)?error.code:undefined
      const known=['Invalid MLS commit sequence or sender','Waiting for the MLS message epoch','Waiting for the MLS Welcome']
      result.reason=known.includes(error?.message)?error.message:'Other receive failure'
      result.frames=typeof error?.stack==='string'?error.stack.split('\n').slice(1,8).filter(line=>line.trim().startsWith('at ')).map(line=>line.slice(0,300)):[]
    }
    return result
  },
  async expect(messageID, text) {
    await wait(() => received.has(messageID), 'Encrypted delivery was not projected', 60000)
    assert(!received.get(messageID)?.encryptedUnavailable, 'Encrypted delivery rejected')
    assert(received.get(messageID)?.textElem?.content === text, 'Recipient projection differs')
    return { received: true, messageID }
  },
  async repeatWire(wire, peer, text) {
    for (let index = 0; index < 2; index++) {
      const value = await product.chat.receive(structuredClone(wire))
      assert(value.clientMsgID === wire.clientMsgID && value.textElem?.content === text, 'Repeated wire changed its authenticated projection')
    }
    const conversation = (await sdk.getOneConversation({ sourceID: peer, sessionType: 1 })).data
    const page = await product.chat.history(conversation)
    assert(page.messageList.filter(message => message.clientMsgID === wire.clientMsgID).length === 1, 'Repeated wire duplicated persisted history')
    return { injectedProductReceives: 2, persistedCopies: 1 }
  },
  async history(peer, messageID, text, group = false) {
    const conversation = (await sdk.getOneConversation({ sourceID: peer, sessionType: group ? 3 : 1 })).data
    const result = await product.chat.history(conversation)
    const rows = result.messageList ?? result.messages ?? result
    assert(Array.isArray(rows), 'Unexpected local history shape')
    assert(rows.some(item => item.clientMsgID === messageID && item.textElem?.content === text), 'Encrypted local history did not survive reopen')
    return { restored: true, messageID }
  },
  async backup(markers) {
    let completed = false
    let uploaded = 0
    for (let attempt = 0; attempt < 16; attempt++) {
      const progress = await product.actions.uploadLocalHistory(4)
      uploaded += progress.uploaded
      if (progress.scanFinished) { completed = true; break }
    }
    assert(completed, 'Backup did not finish its bounded scan')
    const binding = await product.session()
    const enrollment = await binding.worker.command({ type: 'enrollment' })
    assert(enrollment.kind === 'enrollment' && enrollment.value?.phase === 'active', 'Backup device was not active')
    const keyVersion = enrollment.value.keyVersion
    const response = await requestE2EE(auth, 'history/list', { deviceID: binding.deviceID, keyVersion, after: '' })
    assert(Array.isArray(response.chunks) && response.chunks.length > 0, 'Cloud backup manifest was empty')
    let verifiedBytes = 0
    for (const chunk of response.chunks) {
      assert(chunk.owned === true, 'Backup object was not owned by chat')
      const bytes = new Uint8Array(await downloadOwnedHistoryCiphertext(auth, binding.deviceID, keyVersion, chunk.chunkID, chunk))
      try {
        assert(markers.every(text => !new TextDecoder().decode(bytes).includes(text)), 'Backup object contained a synthetic plaintext marker')
        verifiedBytes += bytes.byteLength
      } finally { bytes.fill(0) }
    }
    return { uploaded, manifestChunks: response.chunks.length, verifiedBytes, scanFinished: completed, ciphertextMarkersAbsent: true }
  },
  async rotateAccount() {
    assert(qaRecovery?.byteLength>0,'QA recovery code is absent')
    await product.actions.rotate(qaRecovery)
    const binding=await product.session()
    const enrollment=await binding.worker.command({type:'enrollment'})
    assert(enrollment.kind==='enrollment'&&enrollment.value?.phase==='active','Rotated device is not active')
    const keys=await binding.worker.command({type:'historyKeyVersions'})
    assert(keys.kind==='versions','History key inventory unavailable')
    return {version:enrollment.value.keyVersion,retainedVersions:keys.value}
  },
  async migrateStep() {
    return product.actions.migrateCloudHistory(4)
  },
  async migrationState() {
    const binding=await product.session()
    const enrollment=await binding.worker.command({type:'enrollment'})
    assert(enrollment.kind==='enrollment'&&enrollment.value?.phase==='active','Migration device is not active')
    const version=enrollment.value.keyVersion
    const state=await requestE2EE(auth,'history/migration',{deviceID:binding.deviceID,keyVersion:version})
    const keys=await binding.worker.command({type:'historyKeyVersions'})
    assert(keys.kind==='versions','History key inventory unavailable')
    return {version,historyFloor:state.historyFloor,cleanupPending:state.cleanupPending,retainedVersions:keys.value,chunks:(state.chunks??[]).map(c=>({version:c.keyVersion,bytes:c.bytes}))}
  },
  async close() {
    qaRecovery?.fill(0);qaRecovery=undefined
    await globalThis.businessQA.releaseInitialRace(true)
    await product?.close()
    current = false
    await sdk?.logout()
    received.clear()
    sentWires.clear()
    return { closed: true, errors: errors.slice() }
  },
}
