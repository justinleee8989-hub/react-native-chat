import assert from 'node:assert/strict'
import test from 'node:test'
import { desktopVersionIn } from './desktop-app.ts'

test('the desktop app version is read from the user agent its shell writes', () => {
  assert.equal(desktopVersionIn('Mozilla/5.0 (Macintosh) Chrome/138.0 Electron/37.2.6 Safari/537.36 XIM-Desktop/1.0.7'), '1.0.7')
  assert.equal(desktopVersionIn('Mozilla/5.0 XIM-Desktop/1.2.0-beta.1 Other/2'), '1.2.0-beta.1')
})

test('a browser tab or a phone has no desktop app version', () => {
  assert.equal(desktopVersionIn('Mozilla/5.0 (Macintosh) Chrome/138.0 Safari/537.36'), undefined)
  assert.equal(desktopVersionIn('Mozilla/5.0 NotXIM-Desktop/1.0.0'), undefined)
  assert.equal(desktopVersionIn(undefined), undefined)
})
