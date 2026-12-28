import assert from 'node:assert/strict'
import test from 'node:test'
import { desktopPlatformIn, desktopVersionIn } from './desktop-app.ts'

test('the desktop app version is read from the user agent its shell writes', () => {
  assert.equal(desktopVersionIn('Mozilla/5.0 (Macintosh) Chrome/138.0 Electron/37.2.6 Safari/537.36 XIM-Desktop/1.0.7'), '1.0.7')
  assert.equal(desktopVersionIn('Mozilla/5.0 XIM-Desktop/1.2.0-beta.1 Other/2'), '1.2.0-beta.1')
})

test('a browser tab or a phone has no desktop app version', () => {
  assert.equal(desktopVersionIn('Mozilla/5.0 (Macintosh) Chrome/138.0 Safari/537.36'), undefined)
  assert.equal(desktopVersionIn('Mozilla/5.0 NotXIM-Desktop/1.0.0'), undefined)
  assert.equal(desktopVersionIn(undefined), undefined)
})

test('the version table platform is windows on Windows and mac otherwise', () => {
  assert.equal(desktopPlatformIn('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/138.0 Electron/37.2.6 XIM-Desktop/1.0.20'), 'windows')
  assert.equal(desktopPlatformIn('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/138.0 XIM-Desktop/1.0.20'), 'mac')
  assert.equal(desktopPlatformIn(undefined), 'mac')
})
