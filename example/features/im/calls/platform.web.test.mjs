import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const require = createRequire(new URL('../../../../package.json', import.meta.url))
const React = require('react')
const { createRoot } = require('test-renderer')
const { transformSync } = require('@babel/core')
const file = fileURLToPath(new URL('./platform.web.tsx', import.meta.url))

// LiveKit mutates a publication when its subscribed track arrives. Exercise the
// actual compiler, which assumes props stay immutable between renders.
test('compiled Web media attaches, replaces and detaches a stable publication audio track', async () => {
  const result = transformSync(readFileSync(file, 'utf8'), {
    filename: file,
    configFile: false,
    babelrc: false,
    presets: [require.resolve('@babel/preset-typescript')],
    plugins: [
      [require.resolve('babel-plugin-react-compiler'), { target: '19' }],
      [require.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }],
      require.resolve('@babel/plugin-transform-modules-commonjs'),
    ],
  })
  const exports = {}
  vm.runInNewContext(result.code, {
    exports,
    HTMLVideoElement: class {},
    require: name => name === 'livekit-client'
      ? { Track: { Kind: { Audio: 'audio' }, Source: { Microphone: 'microphone', ScreenShareAudio: 'screen_share_audio' } } }
      : require(name),
  }, { filename: file })
  const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const renderer = createRoot()
  const proto = Object.getPrototypeOf(renderer.container)
  const previousAppend = Object.getOwnPropertyDescriptor(proto, 'appendChild')
  const attached = []
  const detached = []
  const children = []
  // Supply only the DOM host operations used by the real component's effect.
  Object.defineProperty(proto, 'appendChild', { configurable: true, value: element => children.push(element) })
  const track = id => ({
    id,
    attach () {
      attached.push(id)
      return {
        id,
        style: {},
        remove () {
          const index = children.findIndex(child => child.id === id)
          if (index >= 0)
            children.splice(index, 1)
        },
      }
    },
    detach () { detached.push(id) },
  })
  const publication = { kind: 'audio', source: 'microphone', trackSid: 'remote-audio', track: undefined }
  const participant = { isLocal: false, setVolume () {} }
  const render = () => React.act(async () => renderer.render(React.createElement(exports.MediaTrack, { publication, participant, track: publication.track })))
  try {
    await render()
    assert.deepEqual(attached, [])
    publication.track = track('first')
    await render()
    assert.deepEqual(attached, ['first'])
    publication.track = track('replacement')
    await render()
    assert.deepEqual(attached, ['first', 'replacement'])
    assert.deepEqual(detached, ['first'])
    assert.deepEqual(children.map(child => child.id), ['replacement'])
    publication.track = undefined
    await render()
    assert.deepEqual(detached, ['first', 'replacement'])
    assert.deepEqual(children, [])
  } finally {
    await React.act(async () => renderer.unmount())
    if (previousAppend)
      Object.defineProperty(proto, 'appendChild', previousAppend)
    else
      delete proto.appendChild
    if (previousAct === undefined)
      delete globalThis.IS_REACT_ACT_ENVIRONMENT
    else
      globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct
  }
})
