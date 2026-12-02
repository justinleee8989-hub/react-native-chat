import test from 'node:test'
import assert from 'node:assert/strict'
import { createAttachmentBatchManager } from './attachment-batch.ts'

test('durable batch resumes explicitly with stable ID after an ambiguous send and isolates accounts', async () => {
  const records = new Map()
  let account = 'server/account'
  let epoch = 1
  let sends = 0
  const persistence = {
    retain: async (_scope, id, media) => ({ ...media, uri: `durable:${id}` }),
    save: async (scope, batch) => records.set(`${scope}/${batch.id}`, structuredClone(batch)),
    load: async scope => [...records].filter(([key]) => key.startsWith(`${scope}/`)).map(([, value]) => structuredClone(value)),
    remove: async () => {},
  }
  const deps = { persistence, getScope: () => account, getEpoch: () => epoch,
    createMedia: async () => ({ clientMsgID: 'stable', contentType: 105 }),
    createText: async () => ({}), send: async (_id, message) => { sends++; assert.equal(message.clientMsgID, 'stable'); if (sends === 1) throw Error('network') },
  }
  const manager = createAttachmentBatchManager(deps)
  const batch = await manager.enqueue('chat', [{ type: 'file', uri: 'blob:temporary' }])
  await assert.rejects(manager.run(batch.id), /network/)
  const recovered = createAttachmentBatchManager(deps)
  await recovered.restore()
  assert.equal(sends, 1)
  assert.equal(recovered.list()[0].status, 'failed')
  await recovered.run(batch.id)
  assert.equal(sends, 2)
  account = 'server/other'; epoch++
  recovered.reset()
  await recovered.restore()
  assert.equal(recovered.list().length, 0)
})

test('failed durable acceptance does not publish or send the task', async () => {
  const manager = createAttachmentBatchManager({ getEpoch: () => 1, getScope: () => 'account', createMedia: async () => ({}), createText: async () => ({}), send: async () => assert.fail('sent'), persistence: { retain: async () => { throw Error('quota') }, remove: async () => {}, save: async () => {}, load: async () => [] } })
  await assert.rejects(manager.enqueue('chat', [{ type: 'file', uri: 'x' }]), /quota/)
  assert.equal(manager.list().length, 0)
})

test('checkpoint storage failure prevents network send until persistence succeeds', async () => {
  let saves = 0
  let sends = 0
  const manager = createAttachmentBatchManager({ getEpoch: () => 1, getScope: () => 'scope',
    createMedia: async () => ({ clientMsgID: 'same' }), createText: async () => ({}), send: async () => { sends++ },
    persistence: { retain: async (_scope, _id, media) => media, load: async () => [], remove: async () => {}, save: async () => { saves++; if (saves === 2) throw Error('quota') } },
  })
  const batch = await manager.enqueue('chat', [{ type: 'file', uri: 'x' }])
  await assert.rejects(manager.run(batch.id), /quota/)
  assert.equal(sends, 0)
  await manager.run(batch.id)
  assert.equal(sends, 1)
})

test('logout after preparation retains old account task without sending it', async () => {
  let epoch = 1
  let record
  const deps = { getEpoch: () => epoch, getScope: () => 'scope',
    createMedia: async () => { epoch++; return { clientMsgID: 'original-id' } },
    createText: async () => ({}), send: async () => assert.fail('must not send after logout'),
    persistence: { retain: async (_scope, _id, media) => media, load: async () => record ? [structuredClone(record)] : [], remove: async () => {}, save: async (_scope, value) => { record = structuredClone(value) } },
  }
  const manager = createAttachmentBatchManager(deps)
  const batch = await manager.enqueue('chat', [{ type: 'file', uri: 'durable:file' }])
  await assert.rejects(manager.run(batch.id), /登录已改变/)
  assert.equal(record.items[0].prepared.clientMsgID, 'original-id')
  assert.equal(record.items[0].media.uri, 'durable:file')
  manager.reset()
  await manager.restore()
  assert.equal(manager.list()[0].status, 'failed')
})

test('a post-send checkpoint failure retries storage without sending delivered media again', async () => {
  let saves = 0
  let sends = 0
  const manager = createAttachmentBatchManager({ getEpoch: () => 1, getScope: () => 'scope', createMedia: async () => ({ clientMsgID: 'id' }), createText: async () => ({}), send: async () => { sends++ }, persistence: { retain: async (_scope, _id, media) => media, load: async () => [], remove: async () => {}, save: async () => { if (++saves === 4) throw Error('quota after delivery') } } })
  const batch = await manager.enqueue('chat', [{ type: 'file', uri: 'x' }])
  await assert.rejects(manager.run(batch.id), /quota after delivery/)
  assert.equal(manager.get(batch.id).items[0].status, 'sent')
  await manager.run(batch.id)
  assert.equal(sends, 1)
})

test('ambiguous delivery retry reconciles server history and never resends a delivered ID', async () => {
  let sends = 0
  let reconciles = 0
  const manager = createAttachmentBatchManager({ getEpoch: () => 1,
    createMedia: async () => ({ clientMsgID: 'delivered-id' }), createText: async () => ({}),
    send: async () => { sends++; throw Error('connection closed after delivery') },
    reconcile: async (conversationID, message) => { reconciles++; assert.equal(conversationID, 'chat'); assert.equal(message.clientMsgID, 'delivered-id'); return true },
  })
  const batch = manager.create('chat', [{ type: 'file', uri: 'x' }])
  await assert.rejects(manager.run(batch.id), /connection closed/)
  await manager.run(batch.id)
  assert.equal(sends, 1)
  assert.equal(reconciles, 1)
  assert.equal(manager.get(batch.id).status, 'completed')
})

test('history reconciliation failure blocks resend until a successful history check', async () => {
  let sends = 0
  let checks = 0
  const manager = createAttachmentBatchManager({ getEpoch: () => 1,
    createMedia: async () => ({ clientMsgID: 'unknown-id' }), createText: async () => ({}),
    send: async () => { sends++; if (sends === 1) throw Error('ambiguous') },
    reconcile: async () => { if (++checks === 1) throw Error('history unavailable'); return false },
  })
  const batch = manager.create('chat', [{ type: 'file', uri: 'x' }])
  await assert.rejects(manager.run(batch.id), /ambiguous/)
  await assert.rejects(manager.run(batch.id), /history unavailable/)
  assert.equal(sends, 1)
  assert.equal(manager.get(batch.id).items[0].prepared.clientMsgID, 'unknown-id')
  await manager.run(batch.id)
  assert.equal(sends, 2)
  assert.equal(checks, 2)
})

test('restored sending caption is reconciled before any preparation or resend', async () => {
  let checks = 0
  const saved = { id: 'caption-task', conversationID: 'chat', epoch: 0, scope: 'scope', status: 'sending', cancelled: false,
    items: [{ kind: 'caption', status: 'sending', text: 'caption', prepared: { clientMsgID: 'caption-delivered' } }] }
  const manager = createAttachmentBatchManager({ getEpoch: () => 2, getScope: () => 'scope',
    createMedia: async () => assert.fail('prepare'), createText: async () => assert.fail('recreate caption'), send: async () => assert.fail('resend'),
    reconcile: async (_id, message) => { checks++; assert.equal(message.clientMsgID, 'caption-delivered'); return true },
    persistence: { load: async () => [saved], retain: async () => assert.fail('retain'), save: async () => {}, remove: async () => {} },
  })
  await manager.restore()
  await manager.run('caption-task')
  assert.equal(checks, 1)
  assert.equal(manager.get('caption-task').status, 'completed')
})

test('completed batches do not exhaust the pending-task limit after 51 sequential sends', async () => {
  let sends = 0
  const manager = createAttachmentBatchManager({ getEpoch: () => 1, getScope: () => 'scope',
    createMedia: async () => ({ clientMsgID: `id-${sends}` }), createText: async () => ({}), send: async () => { sends++ },
    persistence: { retain: async (_scope, _id, media) => media, load: async () => [], save: async () => {}, remove: async () => {} },
  })
  for (let index = 0; index < 51; index++) {
    const batch = await manager.enqueue('chat', [{ type: 'file', uri: 'durable:file' }])
    await manager.run(batch.id)
    assert.equal(manager.get(batch.id).status, 'completed')
  }
  assert.equal(sends, 51)
  assert.equal(manager.list().length, 1)
})

test('a protected attachment batch never writes captions or local paths to the regular outbox', async () => {
  const observed = []
  const manager = createAttachmentBatchManager({
    getEpoch: () => 1,
    getScope: () => 'account',
    createMedia: async (media, _, id) => {
      observed.push([media.uri, id])
      return { clientMsgID: 'media' }
    },
    createText: async (text, _, id) => {
      observed.push([text, id])
      return { clientMsgID: 'caption' }
    },
    send: async () => {},
    persistence: {
      retain: async () => assert.fail('retained in legacy storage'),
      save: async () => assert.fail('saved in legacy storage'),
      resolve: async () => assert.fail('resolved from legacy storage'),
      remove: async () => assert.fail('removed from legacy storage'),
      load: async () => [],
    },
  })
  const batch = manager.create('si_alice_bob', [{ type: 'file', uri: 'file:///fixture' }], 'test caption', undefined, false)
  await manager.run(batch.id)
  assert.deepEqual(observed, [['file:///fixture', 'si_alice_bob'], ['test caption', 'si_alice_bob']])
})


function protectedBatchHarness () {
  let protectedMode = true
  const writes = []
  const sends = []
  const deps = {
    getEpoch: () => 1, getScope: () => 'scope', requiresProtection: () => protectedMode,
    createMedia: async () => ({ clientMsgID: 'protected-media', encryptedText: true }),
    createText: async () => ({ clientMsgID: 'protected-caption', encryptedText: true }),
    send: async (_id, message) => { sends.push(message.clientMsgID) },
    persistence: {
      retain: async (_scope, _id, media) => { writes.push('retain'); return media },
      save: async (_scope, batch) => { writes.push(structuredClone(batch)) },
      load: async () => [], remove: async () => {},
    },
  }
  const manager = createAttachmentBatchManager(deps)
  return { deps, manager, writes, sends, mode: value => { protectedMode = value } }
}

test('protected attachment batches stay transient and retain their protection requirement across retries', async () => {
  const h = protectedBatchHarness()
  const batch = await h.manager.enqueue('chat', [{ type: 'file', uri: 'private:file' }], 'private caption')
  assert.equal(batch.requiresProtection, true)
  assert.equal(batch.transient, true)
  assert.equal(batch.scope, undefined)
  h.mode(false)
  await assert.rejects(h.manager.run(batch.id), error => error.key === 'e2ee.messageUnsupported')
  assert.deepEqual(h.writes, [])
  assert.deepEqual(h.sends, [])
  h.mode(true)
  await h.manager.run(batch.id)
  assert.deepEqual(h.sends, ['protected-media', 'protected-caption'])
  assert.deepEqual(h.writes, [])
})

test('a protected reply prevents ordinary attachment retention even without active protection', async () => {
  const h = protectedBatchHarness()
  h.mode(false)
  const reply = { clientMsgID: 'reply', encryptedText: true }
  const batch = await h.manager.enqueue('chat', [{ type: 'file', uri: 'private:file' }], 'caption', reply)
  assert.equal(batch.requiresProtection, true)
  await assert.rejects(h.manager.run(batch.id), error => error.key === 'e2ee.messageUnsupported')
  assert.deepEqual(h.writes, [])
  assert.deepEqual(h.sends, [])
})

test('a newly prepared protected payload cannot be saved in an ordinary batch record', async () => {
  const h = protectedBatchHarness()
  h.mode(false)
  const batch = await h.manager.enqueue('chat', [{ type: 'file', uri: 'ordinary:file' }])
  const writesBeforePreparation = h.writes.length
  await assert.rejects(h.manager.run(batch.id), error => error.key === 'e2ee.messageUnsupported')
  assert.equal(h.writes.length, writesBeforePreparation)
  assert.equal(h.manager.get(batch.id).requiresProtection, true)
  assert.deepEqual(h.sends, [])
})

test('protection lost during preparation blocks delivery and preserves the prepared ID for explicit retry', async () => {
  const h = protectedBatchHarness()
  h.deps.createMedia = async () => {
    h.mode(false)
    return { clientMsgID: 'stable-protected-id', encryptedText: true }
  }
  const batch = await h.manager.enqueue('chat', [{ type: 'file', uri: 'private:file' }])
  await assert.rejects(h.manager.run(batch.id), error => error.key === 'e2ee.messageUnsupported')
  assert.deepEqual(h.sends, [])
  assert.deepEqual(h.writes, [])
  h.mode(true)
  await h.manager.run(batch.id)
  assert.deepEqual(h.sends, ['stable-protected-id'])
})
