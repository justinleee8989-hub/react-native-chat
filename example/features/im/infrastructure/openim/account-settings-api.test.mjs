import test from 'node:test'
import assert from 'node:assert/strict'
import { deleteAccount, fetchLoginDevices, sendFeedback, signOutDevices } from './account-settings-api.ts'

const session = { userID: 'u', imToken: 'im', chatToken: 'chat' }
function recorder (data) {
  const calls = []
  const request = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), token: init.headers.token })
    return { ok: true, json: async () => ({ errCode: 0, data }) }
  }
  return { calls, request }
}

test('devices are read defensively and keep their order', async () => {
  const { calls, request } = recorder({ devices: [
    { platformID: 4, platform: 'OSX', deviceID: 'mac', loginTime: 2, online: true },
    { platform: 'broken' },
    { platformID: 5 },
  ] })
  const devices = await fetchLoginDevices(session, 'http://chat/', request)
  assert.equal(calls[0].url, 'http://chat/user/devices')
  assert.equal(calls[0].token, 'chat')
  assert.deepEqual(devices, [
    { platformID: 4, platform: 'OSX', deviceID: 'mac', loginTime: 2, online: true },
    { platformID: 5, platform: '', deviceID: '', loginTime: 0, online: false },
  ])
})

test('sign-out, feedback and deletion send what the server reads', async () => {
  const { calls, request } = recorder({ deleteTime: 99 })
  await signOutDevices(session, 'http://chat', [2, 5], request)
  await sendFeedback(session, 'http://chat', { content: 'hello there', images: ['https://x/1.png'], appVersion: '1.0.0', system: 'ios 26', platform: 1 }, request)
  assert.equal(await deleteAccount(session, 'http://chat', '123456', request), 99)
  assert.deepEqual(calls.map(call => [call.url.replace('http://chat', ''), call.body]), [
    ['/user/devices/sign_out', { platformIDs: [2, 5] }],
    ['/user/feedback', { content: 'hello there', images: ['https://x/1.png'], appVersion: '1.0.0', system: 'ios 26', platform: 1 }],
    ['/user/delete', { verifyCode: '123456' }],
  ])
})

test('a refusal is the server code', async () => {
  const request = async () => ({ ok: true, json: async () => ({ errCode: 20209, errMsg: 'OwnsGroups' }) })
  await assert.rejects(deleteAccount(session, 'http://chat', '123456', request), error => error.errCode === 20209)
})
