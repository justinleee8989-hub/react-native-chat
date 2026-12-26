import assert from 'node:assert/strict'
import test from 'node:test'
import { zhT } from '../i18n/test-modules.mjs'
import { errorMessage } from './error-message.ts'

test('a locked password sign-in says how many minutes are left', () => {
  assert.equal(errorMessage({ errCode: 20222, errDlt: '125' }, zhT), '密码输错次数过多，请 3 分钟后再试')
  assert.equal(errorMessage({ errCode: 20222, errDlt: '' }, zhT), '密码输错次数过多，请 1 分钟后再试')
})
