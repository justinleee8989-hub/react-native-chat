import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { createDirectoryService } from './directory-service.ts'

function loadDirectory (sdk, prepareEncryptedGroupAdmission) {
  const source = readFileSync(new URL('./directory-client.web.ts', import.meta.url), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  runInNewContext(output, {
    module,
    exports: module.exports,
    require: name => {
      if (name === './directory-service') return { createDirectoryService }
      if (name === './client.web') return { getSDKClient: async () => sdk, prepareEncryptedGroupAdmission }
      throw new Error(`Unexpected dependency ${name}`)
    },
  })
  return module.exports.directory
}

test('the actual Web directory authorizes explicit group creation and invitation', async () => {
  const grants = []
  const directory = loadDirectory({
    createGroup: async () => ({ data: { groupID: 'g', groupName: 'Team' } }),
    inviteUserToGroup: async ({ userIDList }) => {
      if (userIDList.includes('denied')) throw new Error('denied')
      return { data: {} }
    },
  }, () => async (groupID, accounts) => { grants.push([groupID, accounts]) })
  assert.equal((await directory.create('Team', ['alice'])).groupID, 'g')
  await directory.invite('g', ['bob'])
  await assert.rejects(directory.invite('g', ['denied']), /denied/)
  assert.deepEqual(grants, [['g', ['alice']], ['g', ['bob']]])
})

test('the Web directory rejects missing protected ownership before changing server membership', async () => {
  let mutations = 0
  const directory = loadDirectory({
    createGroup: async () => { mutations++; return { data: { groupID: 'g', groupName: 'Team' } } },
    inviteUserToGroup: async () => { mutations++ },
  }, () => { throw new Error('protected owner unavailable') })
  await assert.rejects(directory.create('Team', ['alice']), /owner unavailable/)
  await assert.rejects(directory.invite('g', ['bob']), /owner unavailable/)
  assert.equal(mutations, 0)
})
