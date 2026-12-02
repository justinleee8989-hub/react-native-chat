import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { withI18n } from '../../i18n/test-modules.mjs'

function fixture (owner) {
  const calls = []
  const load = (file, require) => {
    const module = { exports: {} }
    const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    runInNewContext(outputText, { module, exports: module.exports, require })
    return module.exports
  }
  const api = load('./composer-client.web.ts', withI18n(name => {
    if (name === './client.web') {
      const protectedSession = () => {
        if (!owner)
          throw Object.assign(new Error('setup required'), { key: 'e2ee.deviceSetupRequired' })
        return owner
      }
      return { protectedSession, client: { on: () => () => {} }, getSDKClient: async () => {
        protectedSession()
        calls.push(['sdk'])
        return {}
      } }
    }
    if (name === '../../application/composer-state')
      return { parseInputStatus: value => value }
    throw new Error('Unexpected dependency ' + name)
  }))
  return { api, calls }
}

test('without a registered device, drafts and mentions are rejected before touching the SDK', async () => {
  const { api, calls } = fixture()
  const operations = [
    () => api.readDraft('alice', 'sg_group'),
    () => api.writeDraft('alice', 'sg_group', 'private'),
    () => api.readDraftMentions('alice', 'sg_group'),
    () => api.writeDraftMentions('alice', 'sg_group', ['bob']),
    () => api.clearDeliveredDraft('alice', 'sg_group'),
    () => api.createAtMessage('private', [{ userID: 'bob' }]),
  ]
  for (const operation of operations)
    await assert.rejects(operation, error => error.key === 'e2ee.deviceSetupRequired')
  assert.deepEqual(calls, [])
})

test('drafts and mentions go only to the protected session', async () => {
  const calls = []
  const record = name => async (...args) => {
    calls.push([name, ...args])
    return name === 'read' ? 'saved text' : name === 'mentions' ? ['bob'] : name === 'mention' ? { clientMsgID: 'created' } : undefined
  }
  const owner = {
    drafts: { read: record('read'), write: record('write'), mentions: record('mentions'), writeMentions: record('writeMentions'), clear: record('clear') },
    messages: { mention: record('mention') },
  }
  const { api, calls: sdk } = fixture(owner)
  assert.equal(await api.readDraft('alice', 'sg_group'), 'saved text')
  assert.deepEqual(await api.readDraftMentions('alice', 'sg_group'), ['bob'])
  await api.writeDraftMentions('alice', 'sg_group', ['bob'])
  await api.clearDeliveredDraft('alice', 'sg_group')
  await api.writeDraft('alice', 'sg_group', 'draft')
  assert.equal((await api.createAtMessage('mention', [{ userID: 'bob' }])).clientMsgID, 'created')
  assert.deepEqual(calls.map(call => call[0]), ['read', 'mentions', 'writeMentions', 'clear', 'write', 'mention'])
  assert.deepEqual(sdk, [])
})
