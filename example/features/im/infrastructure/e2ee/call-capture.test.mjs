import assert from 'node:assert/strict'
import test from 'node:test'
import { pauseCallCapture, resumeCallCapture, stopCallCapture } from './call-capture.ts'

test('browser capture stops even when SDK cleanup throws', () => {
  const stopped = []
  const track = { mediaStreamTrack: { enabled: true, stop () { stopped.push('browser') } },
    stop () { assert.equal(this.mediaStreamTrack.enabled, false); stopped.push('sdk'); throw new Error('listener failed') } }
  assert.doesNotThrow(() => stopCallCapture(track))
  assert.deepEqual(stopped, ['sdk', 'browser'])
})
test('one already failed capture cannot prevent another track from stopping', () => {
  const first = { mediaStreamTrack: { enabled: true, stop () { throw new Error('closed') } }, stop () {} }
  let stopped = false
  const second = { mediaStreamTrack: { enabled: true, stop () { stopped = true } }, stop () {} }
  for (const track of [first, second]) stopCallCapture(track)
  assert.equal(stopped, true)
  assert.equal(first.mediaStreamTrack.enabled, false)
  assert.equal(second.mediaStreamTrack.enabled, false)
})

function capture () {
  const mediaStreamTrack = { enabled: true, stop () {} }
  const sender = { track: mediaStreamTrack }
  return { mediaStreamTrack, sender, stop () {},
    async pauseUpstream () { sender.track = null },
    async resumeUpstream () { sender.track = mediaStreamTrack },
  }
}

test('pause disables capture immediately and waits for confirmed sender detachment', async () => {
  const track = capture()
  let release
  track.pauseUpstream = () => new Promise(resolve => { release = () => { track.sender.track = null; resolve() } })
  let finished = false
  const pending = pauseCallCapture(track).then(() => { finished = true })
  assert.equal(track.mediaStreamTrack.enabled, false)
  await Promise.resolve()
  assert.equal(finished, false)
  release()
  await pending
  assert.equal(track.sender.track, null)
})

test('ignored or rejected native detach never counts as a successful pause', async () => {
  for (const operation of [async () => {}, async () => { throw new Error('native rejected') }]) {
    const track = capture()
    track.pauseUpstream = operation
    await assert.rejects(pauseCallCapture(track))
    assert.equal(track.mediaStreamTrack.enabled, false)
    assert.equal(track.sender.track, track.mediaStreamTrack)
  }
})

test('sender replacement during pause or resume fails closed', async () => {
  const paused = capture()
  paused.pauseUpstream = async () => { paused.sender = { track: null } }
  await assert.rejects(pauseCallCapture(paused))
  assert.equal(paused.mediaStreamTrack.enabled, false)
  const resumed = capture()
  await pauseCallCapture(resumed)
  resumed.resumeUpstream = async () => { resumed.sender = { track: resumed.mediaStreamTrack } }
  await assert.rejects(resumeCallCapture(resumed, () => true))
  assert.equal(resumed.mediaStreamTrack.enabled, false)
})

test('late resume after session expiration never enables capture', async () => {
  const track = capture()
  await pauseCallCapture(track)
  let release
  let current = true
  track.resumeUpstream = () => new Promise(resolve => { release = () => { track.sender.track = track.mediaStreamTrack; resolve() } })
  const pending = resumeCallCapture(track, () => current)
  assert.equal(track.mediaStreamTrack.enabled, false)
  current = false
  release()
  await pending
  assert.equal(track.mediaStreamTrack.enabled, false)
})

test('resume requires confirmed original capture before enabling it', async () => {
  const track = capture()
  await pauseCallCapture(track)
  const resume = track.resumeUpstream
  track.resumeUpstream = async () => {}
  await assert.rejects(resumeCallCapture(track, () => true))
  assert.equal(track.mediaStreamTrack.enabled, false)
  track.resumeUpstream = resume
  await resumeCallCapture(track, () => true)
  assert.equal(track.mediaStreamTrack.enabled, true)
})
