import assert from 'node:assert/strict'
import test from 'node:test'
import { zhT } from '../i18n/test-modules.mjs'
import { errorMessage } from './error-message.ts'

test('a locked password sign-in says how many minutes are left', () => {
  assert.equal(errorMessage({ errCode: 20222, errDlt: '125' }, zhT), '密码输错次数过多，请 3 分钟后再试')
  assert.equal(errorMessage({ errCode: 20222, errDlt: '' }, zhT), '密码输错次数过多，请 1 分钟后再试')
})

test('a sign-in token still waiting for approval is refused with its own code (20223), said as such', () => {
  assert.equal(errorMessage({ errCode: 20223, errMsg: 'ErrSignInPendingApproval' }, zhT), '这次登录还在等待已登录设备确认')
})
