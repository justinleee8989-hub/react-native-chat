import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { HANDSHAKE_TIMEOUT, limitHandshake } from './web-socket-deadline.ts'

class FakeSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 3
  readyState = FakeSocket.CONNECTING
  closed = 0
  listeners = new Map()
  constructor (url) { this.url = url }
  addEventListener (name, listener) { this.listeners.set(name, [...this.listeners.get(name) || [], listener]) }
  emit (name) {
    this.readyState = name === 'open' ? FakeSocket.OPEN : FakeSocket.CLOSED
    for (const listener of this.listeners.get(name) || []) listener()
  }
  close () {
    this.closed++
    this.emit('close')
  }
}

function limited (isServer = url => url.startsWith('wss://im.test')) {
  const scope = { WebSocket: FakeSocket }
  limitHandshake(scope, isServer)
  return scope.WebSocket
}

test('a handshake the server never answers is closed after the native SDK deadline', t => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const socket = new (limited())('wss://im.test?compression=gzip')

  mock.timers.tick(HANDSHAKE_TIMEOUT - 1)
  assert.equal(socket.closed, 0)
  mock.timers.tick(1)
  assert.equal(socket.closed, 1, 'the SDK sees a failed dial and retries')
})

test('an opened or failed socket is left alone', t => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const Socket = limited()
  const opened = new Socket('wss://im.test')
  const failed = new Socket('wss://im.test')

  opened.emit('open')
  failed.emit('close')
  mock.timers.tick(HANDSHAKE_TIMEOUT)

  assert.equal(opened.closed, 0)
  assert.equal(failed.closed, 0)
})

test('other sockets, such as call media, keep the browser behavior', t => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const socket = new (limited())('wss://media.test/rtc')

  mock.timers.tick(HANDSHAKE_TIMEOUT)

  assert.equal(socket.closed, 0)
  assert.ok(socket instanceof FakeSocket)
})

test('a page without WebSocket is left unchanged', () => {
  const scope = {}
  limitHandshake(scope, () => true)
  assert.deepEqual(scope, {})
})
