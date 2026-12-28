const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { fileURLToPath } = require('node:url')
const { createAppProtocol } = require('./protocol.cjs')
const { readAppMetadata } = require('./app-metadata.cjs')
const { stageDesktop } = require('./stage.cjs')
const { e2eeRuntimeFiles, e2eeWebDirectory } = require('../scripts/prepare-e2ee-web.cjs')

const servers = { chat: 'https://im.example.com/chat-api', api: 'https://im.example.com/im-api', ws: 'wss://im.example.com/im-ws/' }

const page = '<!doctype html><html><head><title>XIM</title></head><body>XIM document<script src="/app.js" defer></script></body></html>'

async function fixture (t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xim-desktop-shell-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const web = path.join(root, 'web')
  await fs.mkdir(web)
  await fs.writeFile(path.join(web, 'index.html'), page)
  await fs.writeFile(path.join(web, 'app.js'), 'XIM script')
  for (const file of e2eeRuntimeFiles) {
    await fs.mkdir(path.dirname(path.join(web, file)), { recursive: true })
    await fs.writeFile(path.join(web, file), 'E2EE asset')
  }
  const reads = []
  const handler = await createAppProtocol(web, async (url, options) => {
    reads.push({ url, options })
    return new Response(options.method === 'HEAD' ? null : await fs.readFile(fileURLToPath(url)))
  })
  return { root, web, handler, reads }
}

function request (url, method = 'GET', headers = {}, destination = '') {
  return { url, method, headers: new Headers(headers), destination }
}

test('serves only the exact local origin, bundle assets and SPA routes', async t => {
  const env = await fixture(t)
  assert.equal(await (await env.handler(request('app://xim/chats/contacts'))).text(), page)
  assert.equal(await (await env.handler(request('app://xim/app.js'))).text(), 'XIM script')
  for (const url of ['app://outside/app.js', 'app://xim:80/app.js', 'app://user@xim/app.js', 'https://xim/app.js'])
    assert.equal((await env.handler(request(url))).status, 404)
  assert.equal((await env.handler(request('app://xim/app.js', 'POST'))).status, 405)
  assert.equal((await env.handler(request('app://xim/missing.js'))).status, 404)
  assert.equal((await env.handler(request('app://xim/missing', 'GET', {}, 'worker'))).status, 404)
  const head = await env.handler(request('app://xim/app.js', 'HEAD', { Range: 'bytes=0-3' }))
  assert.equal(await head.text(), '')
  assert.equal(env.reads.at(-1).options.headers.get('Range'), 'bytes=0-3')
  assert.equal(head.headers.get('X-Content-Type-Options'), 'nosniff')
  for (const url of ['app://xim/', 'app://xim/chats/contacts', 'app://xim/app.js']) {
    const response = await env.handler(request(url))
    assert.equal(response.headers.get('Cross-Origin-Opener-Policy'), 'same-origin')
    assert.equal(response.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp')
    assert.equal(response.headers.get('Cross-Origin-Resource-Policy'), 'same-origin')
  }
})

test('rejects encoded traversal, malformed escapes, sibling-prefix paths and external symlinks', async t => {
  const env = await fixture(t)
  const outside = path.join(env.root, 'web-other')
  await fs.mkdir(outside)
  await fs.writeFile(path.join(outside, 'secret'), 'do not serve')
  await fs.symlink(path.join(outside, 'secret'), path.join(env.web, 'link'))
  for (const pathname of ['/..%2fweb-other/secret', '/%2e%2e%2fweb-other/secret', '/bad%zz', '/%00', '/a%5cb', '/link'])
    assert.equal((await env.handler(request('app://xim' + pathname))).status, 404)
  assert.equal(env.reads.length, 0)
})

test('stages the maintained shell without replacing prior output or signing anything', async t => {
  const env = await fixture(t)
  const output = path.join(env.root, 'new-app')
  await fs.rm(path.join(env.web, `${e2eeWebDirectory}/keys-worker.js`))
  await assert.rejects(stageDesktop({ webDirectory: env.web, outputDirectory: output, version: '1.0.0-beta.5', servers }), { code: 'XIM_E2EE_ASSETS' })
  await assert.rejects(fs.stat(output), { code: 'ENOENT' })
  await fs.writeFile(path.join(env.web, `${e2eeWebDirectory}/keys-worker.js`), 'E2EE asset')
  await assert.rejects(stageDesktop({ webDirectory: env.web, outputDirectory: output, version: '1.0.0-beta.5', servers }), { code: 'XIM_SERVERS' })
  await assert.rejects(fs.stat(output), { code: 'ENOENT' })
  await fs.mkdir(path.join(env.web, '_expo'))
  await fs.writeFile(path.join(env.web, '_expo', 'entry.js'), JSON.stringify(servers))
  await stageDesktop({ webDirectory: env.web, outputDirectory: output, version: '1.0.0-beta.5', servers })
  const metadata = JSON.parse(await fs.readFile(path.join(output, 'package.json')))
  assert.equal(metadata.main, 'main.cjs')
  assert.equal(metadata.version, '1.0.0-beta.5')
  assert.deepEqual(metadata.ximConnect, ['https://im.example.com', 'wss://im.example.com'])
  // Where the key vault sends group-key copies: the page's chat server, nowhere else.
  assert.equal(metadata.ximChat, new URL(servers.chat).href.replace(/\/$/, ''))
  // The shell reads back what staging recorded, and the vault bundle it names is in the output.
  const read = await readAppMetadata(output)
  assert.deepEqual(read, { connect: metadata.ximConnect, chat: metadata.ximChat, vault: metadata.ximVault })
  for (const file of [read.vault.module, read.vault.wasm, 'e2ee/vault-service.cjs', 'app-metadata.cjs', 'platforms.cjs'])
    assert.ok((await fs.stat(path.join(output, file))).isFile(), file)
  assert.ok((await fs.readFile(path.join(output, 'csp.cjs'), 'utf8')).includes('contentSecurityPolicy'))
  // The Trusted Types policy is the page's first script.
  assert.equal(await fs.readFile(path.join(output, 'web/index.html'), 'utf8'), page.replace('<head>', '<head><script src="/xim-trusted-types.js"></script>'))
  assert.ok((await fs.readFile(path.join(output, 'web/xim-trusted-types.js'), 'utf8')).includes("createPolicy('default'"))
  assert.ok((await fs.readFile(path.join(output, 'e2ee/vault-host.cjs'), 'utf8')).includes('installKeyVault'))
  await assert.rejects(stageDesktop({ webDirectory: env.web, outputDirectory: output, version: '1.0.0', servers }), { code: 'EEXIST' })
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'package.json'))).version, '1.0.0-beta.5')
  await assert.rejects(stageDesktop({ webDirectory: env.web, outputDirectory: path.join(env.web, 'recursive'), version: '1.0.0', servers }), /inside/)
})

test('rejects symlinked exports and removes only a partially created new output', async t => {
  const env = await fixture(t)
  const output = path.join(env.root, 'rejected-app')
  const original = path.join(env.root, 'outside')
  await fs.writeFile(original, 'original')
  await fs.symlink(original, path.join(env.web, 'external'))
  await assert.rejects(stageDesktop({ webDirectory: env.web, outputDirectory: output, version: '1.0.0', servers }), /regular/)
  await assert.rejects(fs.stat(output), { code: 'ENOENT' })
  assert.equal(await fs.readFile(original, 'utf8'), 'original')
})


test('never substitutes the SPA document for a worker, media or stylesheet directory', async t => {
  const env = await fixture(t)
  await fs.mkdir(path.join(env.web, 'assets'))
  for (const destination of ['worker', 'sharedworker', 'script', 'style', 'image', 'audio', 'video', 'font']) {
    assert.equal((await env.handler(request('app://xim/assets', 'GET', {}, destination))).status, 404)
    assert.equal((await env.handler(request('app://xim/missing', 'GET', {}, destination))).status, 404)
  }
  assert.equal(env.reads.length, 0)
  assert.equal(await (await env.handler(request('app://xim/assets', 'GET', {}, 'document'))).text(), page)
})

test('sends the page policy with HTML documents and leaves the framed player its own', async t => {
  const env = await fixture(t)
  const player = path.join(env.web, 'xim-e2ee', 'v9', 'media')
  await fs.mkdir(player, { recursive: true })
  await fs.writeFile(path.join(player, 'player.html'), 'player')
  const handler = await createAppProtocol(env.web, async url => new Response(await fs.readFile(fileURLToPath(url))), { policy: "default-src 'none'" })
  for (const url of ['app://xim/', 'app://xim/index.html', 'app://xim/chats/contacts'])
    assert.equal((await handler(request(url))).headers.get('Content-Security-Policy'), "default-src 'none'")
  assert.equal((await handler(request('app://xim/xim-e2ee/v9/media/player.html'))).headers.get('Content-Security-Policy'), "frame-ancestors 'self'")
  assert.equal((await handler(request('app://xim/app.js'))).headers.get('Content-Security-Policy'), null)
})
