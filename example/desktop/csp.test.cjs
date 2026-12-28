const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { connectOrigins, contentSecurityPolicy } = require('./csp.cjs')
const { desktopServers } = require('./stage.cjs')
const serverDefaults = require('../features/im/server-defaults.json')

const directives = policy => new Map(policy.split('; ').map(item => {
  const [name, ...values] = item.split(' ')
  return [name, values]
}))

test('reads the servers as the Web build does, with its local defaults only for a dev build', () => {
  assert.throws(() => desktopServers({}), { code: 'XIM_SERVERS_UNSET', message: /EXPO_PUBLIC_OPENIM_CHAT_URL, EXPO_PUBLIC_OPENIM_API_URL, EXPO_PUBLIC_OPENIM_WS_URL/ })
  assert.throws(() => desktopServers({ EXPO_PUBLIC_OPENIM_CHAT_URL: 'https://a.test', EXPO_PUBLIC_OPENIM_API_URL: 'https://a.test' }), { code: 'XIM_SERVERS_UNSET', message: /^Set EXPO_PUBLIC_OPENIM_WS_URL / })
  const local = { chat: 'http://127.0.0.1:10008', api: 'http://127.0.0.1:10002', ws: 'ws://127.0.0.1:10001', extra: [] }
  assert.deepEqual(desktopServers({}, { dev: true }), local)
  assert.deepEqual(desktopServers({ XIM_DESKTOP_DEV: '1' }), local)
  const servers = desktopServers({
    EXPO_PUBLIC_OPENIM_CHAT_URL: 'https://im.example.com/chat-api',
    EXPO_PUBLIC_OPENIM_API_URL: 'https://im.example.com/im-api',
    EXPO_PUBLIC_OPENIM_WS_URL: 'wss://im.example.com/im-ws/',
    XIM_DESKTOP_CONNECT_ORIGINS: 'https://files.example.com, wss://rtc.example.com:7880',
  })
  assert.deepEqual(servers.extra, ['https://files.example.com', 'wss://rtc.example.com:7880'])
  assert.deepEqual(connectOrigins(servers), [
    'https://files.example.com', 'https://im.example.com', 'https://rtc.example.com:7880',
    'wss://files.example.com', 'wss://im.example.com', 'wss://rtc.example.com:7880',
  ])
})

// Expo inlines only literal process.env.EXPO_PUBLIC_* reads, so config.ts spells the names out.
test('features/im/config.ts reads the variables and defaults of server-defaults.json', () => {
  const config = fs.readFileSync(path.join(__dirname, '../features/im/config.ts'), 'utf8')
  for (const [key, { env, local }] of Object.entries(serverDefaults))
    assert.ok(config.includes(`${key}: process.env.${env} || '${local}',`), `${key} in config.ts`)
  // Imported, the whole file (local addresses included) lands in release bundles.
  assert.ok(!config.includes('server-defaults.json\''), 'config.ts must not import server-defaults.json')
})

test('refuses anything but plain http(s) and ws(s) server URLs', () => {
  for (const value of ['javascript:alert(1)', 'file:///etc/passwd', 'https://user:pass@im.example.com', 'not a url', 'data:text/plain,x'])
    assert.throws(() => connectOrigins({ chat: value, api: 'https://a.test', ws: 'wss://a.test' }), /server URL/)
})

test('the page policy allows its own code and wasm, the configured servers and nothing else', () => {
  const policy = contentSecurityPolicy({ connect: ['https://im.example.com', 'wss://im.example.com'] })
  const map = directives(policy)
  assert.deepEqual(map.get('default-src'), ["'none'"])
  assert.deepEqual(map.get('script-src'), ["'self'", "'wasm-unsafe-eval'"])
  assert.ok(!policy.includes("'unsafe-eval'"))
  assert.ok(!map.get('script-src').includes("'unsafe-inline'"))
  assert.deepEqual(map.get('connect-src'), ["'self'", 'blob:', 'data:', 'https://im.example.com', 'wss://im.example.com'])
  assert.deepEqual(map.get('img-src'), ["'self'", 'blob:', 'data:', 'https://im.example.com'])
  assert.deepEqual(map.get('worker-src'), ["'self'", 'blob:'])
  for (const [name, value] of [['object-src', "'none'"], ['base-uri', "'none'"], ['form-action', "'none'"], ['frame-ancestors', "'none'"], ['frame-src', "'self'"]])
    assert.deepEqual(map.get(name), [value])
  assert.ok(!policy.includes('*'))
  assert.deepEqual(map.get('require-trusted-types-for'), ["'script'"])
  assert.deepEqual(map.get('trusted-types'), ['default'])
})

test('without recorded servers the page reaches none; a malformed origin is refused', () => {
  assert.deepEqual(directives(contentSecurityPolicy()).get('connect-src'), ["'self'", 'blob:', 'data:'])
  for (const bad of ['*', 'https://a.test/path', "https://a.test 'unsafe-eval'", 'https://a.test;script-src *', 'javascript:x', 'https://*.a.test', 42])
    assert.throws(() => contentSecurityPolicy({ connect: [bad] }), /Invalid connect origin/)
})
