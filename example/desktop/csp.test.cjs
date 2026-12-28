const assert = require('node:assert/strict')
const test = require('node:test')
const { connectOrigins, contentSecurityPolicy } = require('./csp.cjs')

const directives = policy => new Map(policy.split('; ').map(item => {
  const [name, ...values] = item.split(' ')
  return [name, values]
}))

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
