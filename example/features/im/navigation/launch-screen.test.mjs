import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LAUNCH_SCREEN_MIN_MS, launchScreenMinLeft } from './launch-screen.ts'

test('the launch screen stays its minimum from the start of the code, then nothing more', () => {
  const now = Date.now()
  const left = launchScreenMinLeft(now)
  assert.ok(left > LAUNCH_SCREEN_MIN_MS - 1000 && left <= LAUNCH_SCREEN_MIN_MS)
  assert.equal(launchScreenMinLeft(now + LAUNCH_SCREEN_MIN_MS), 0)
  assert.equal(launchScreenMinLeft(now + 60_000), 0)
})
