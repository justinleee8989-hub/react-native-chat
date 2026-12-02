import assert from 'node:assert/strict'
import test from 'node:test'
import { createDirectoryService } from './directory-service.ts'

for (const web of [false, true]) {
  test(`${web ? 'web envelope' : 'native raw'} directory preserves pagination and friend request direction`, async () => {
    const wrap = value => web ? { data: value } : value
    const sdk = {
      getFriendListPage: async params => {
        assert.deepEqual(params, { offset: 30, count: 30, filterBlack: true })
        return wrap([{ userID: 'bob', nickname: 'Bob' }])
      },
      acceptFriendApplication: async params => {
        assert.deepEqual(params, { toUserID: 'applicant', handleMsg: '' })
        return wrap({})
      },
    }
    const service = createDirectoryService(async () => sdk, value => web ? value.data : value)
    assert.equal((await service.friends(30))[0].userID, 'bob')
    await service.respond('applicant', true)
  })
}
test('invalid list responses cannot masquerade as a successful empty directory', async () => {
  const service = createDirectoryService(async () => ({ getFriendListPage: async () => ({ unexpected: true }) }), value => value)
  await assert.rejects(service.friends(), /响应格式不正确/)
})

test('missing users resolve as an empty result while unrelated SDK errors propagate', async () => {
  for (const missingUser of [
    new Error('user not found'),
    { errMsg: 'userID does not exist' },
  ]) {
    const missingService = createDirectoryService(async () => ({ getUsersInfo: async () => { throw missingUser } }), value => value)
    assert.deepEqual(await missingService.users('absent-user'), [])
  }

  const outage = new Error('directory unavailable')
  const failingService = createDirectoryService(async () => ({ getUsersInfo: async () => { throw outage } }), value => value)
  await assert.rejects(failingService.users('existing-user'), error => error === outage)
})


test('only completed explicit create and invite actions authorize encrypted accounts', async () => {
  const grants = []
  const service = createDirectoryService(async () => ({
    createGroup: async () => ({ groupID: 'g', groupName: 'Team' }),
    inviteUserToGroup: async ({ userIDList }) => { if (userIDList.includes('rejected')) throw new Error('denied') },
  }), value => value, () => async (group, users) => { grants.push([group, users]) })
  await service.create('Team', ['alice'])
  await service.invite('g', ['bob'])
  await assert.rejects(service.invite('g', ['rejected']), /denied/)
  assert.deepEqual(grants, [['g', ['alice']], ['g', ['bob']]])
})

test('records an already-created group before encryption setup fails and resumes without creating again', async () => {
  let created = 0
  let attempts = 0
  let saved
  const service = createDirectoryService(async () => ({
    createGroup: async () => { created++; return { groupID: 'existing', groupName: 'Team' } },
  }), value => value, () => async (group, users) => {
    assert.equal(group, 'existing')
    assert.deepEqual(users, ['alice'])
    if (++attempts === 1) throw new Error('encryption setup offline')
  })
  await assert.rejects(service.create('Team', ['alice'], group => { saved = group.groupID }), /offline/)
  assert.equal(saved, 'existing')
  await service.resumeCreation(saved, ['alice'])
  assert.equal(created, 1)
  assert.equal(attempts, 2)
})

for (const operation of ['create', 'invite']) {
  for (const mutateSDKInput of [false, true]) {
    test(`${operation} keeps the selected accounts across caller and SDK mutation (${mutateSDKInput})`, async () => {
      const users = ['approved']
      const grants = []
      const capture = accounts => {
        assert.deepEqual(accounts, ['approved'])
        if (mutateSDKInput) accounts.push('sdk-added')
      }
      const service = createDirectoryService(async () => ({
        createGroup: async ({ memberUserIDs }) => { capture(memberUserIDs); return { groupID: 'g', groupName: 'Team' } },
        inviteUserToGroup: async ({ userIDList }) => { capture(userIDList); return {} },
      }), value => value, () => async (group, accounts) => { grants.push([group, accounts]) })
      const pending = operation === 'create'
        ? service.create('Team', users, () => users.push('callback-added'))
        : service.invite('g', users)
      users.splice(0, 1, 'caller-added')
      await pending
      assert.deepEqual(grants, [['g', ['approved']]])
    })
  }
}
