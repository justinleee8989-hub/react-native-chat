const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const withIosPushNotifications = require('../plugins/withIosPushNotifications.cjs')

/** A CAF file's length in seconds: its frames (the packet table's, or packets × frames each) over its rate. */
function cafSeconds (file) {
  const bytes = fs.readFileSync(file)
  assert.equal(bytes.subarray(0, 4).toString(), 'caff')
  let rate = 0
  let framesPerPacket = 0
  let bytesPerPacket = 0
  let frames = 0
  let dataBytes = 0
  for (let at = 8; at + 12 <= bytes.length;) {
    const type = bytes.subarray(at, at + 4).toString()
    const size = Number(bytes.readBigInt64BE(at + 4))
    const body = at + 12
    if (type === 'desc') {
      rate = bytes.readDoubleBE(body)
      bytesPerPacket = bytes.readUInt32BE(body + 16)
      framesPerPacket = bytes.readUInt32BE(body + 20)
    } else if (type === 'pakt') {
      frames = Number(bytes.readBigInt64BE(body + 8))
    } else if (type === 'data') {
      dataBytes = (size < 0 ? bytes.length - body : size) - 4
    }
    if (size < 0)
      break
    at = body + size
  }
  return (frames || dataBytes / bytesPerPacket * framesPerPacket) / rate
}

test('the iOS build gets the push entitlement, and nothing is set up for Android', async () => {
  const config = withIosPushNotifications({ name: 'XIM', slug: 'xim', ios: {}, android: {} })
  assert.deepEqual(Object.keys(config.mods), ['ios'])
  const entitlements = await config.mods.ios.entitlements({ modResults: {}, modRequest: {}, modRaw: {} })
  assert.equal(entitlements.modResults['aps-environment'], 'development')
  assert.equal(entitlements.modResults['com.apple.developer.usernotifications.time-sensitive'], true)
})

test('the call ringtone it bundles is short enough for iOS to play it (at most 30 s)', () => {
  const seconds = cafSeconds(path.join(__dirname, '..', withIosPushNotifications.CALL_SOUND))
  assert.ok(seconds > 20 && seconds <= 30, `${seconds} s`)
})
