import test from 'node:test'
import assert from 'node:assert/strict'
import { applyInitialMedia, cameraForAppState } from './media-setup.ts'
test('starts the selected media only, releases a late grant after hangup', async () => {
 let active = true
 const seen = []
 const room = { localParticipant: { trackPublications: new Map([['mic', {track:{stop:()=>seen.push(['stop'])}}]]), setMicrophoneEnabled: async v => { seen.push(['mic', v]); if (v) active = false }, setCameraEnabled: async v => seen.push(['camera', v]) } }
 await applyInitialMedia(room, { microphone: true, camera: true, speaker: true }, () => active)
 assert.deepEqual(seen, [['mic', true], ['stop'], ['mic', false]])
})
test('does not open a camera when outgoing preference was off', async () => {
 const seen = []
 const room = { localParticipant: { setMicrophoneEnabled: async v => seen.push(['mic', v]), setCameraEnabled: async v => seen.push(['camera', v]) } }
 await applyInitialMedia(room, { microphone: false, camera: false, speaker: true }, () => true)
 assert.deepEqual(seen, [['mic', false], ['camera', false]])
})
test('a camera that is on goes off in the background and back on in the foreground, on phones only', () => {
 assert.equal(cameraForAppState('background', true, false), false)
 assert.equal(cameraForAppState('active', true, false), true)
 // Control Center or a system sheet: the app is still on screen.
 assert.equal(cameraForAppState('inactive', true, false), undefined)
 // A camera the user turned off stays off; a browser tab keeps its camera.
 assert.equal(cameraForAppState('active', false, false), undefined)
 assert.equal(cameraForAppState('background', true, true), undefined)
})
