const fs = require('node:fs/promises')
const path = require('node:path')

const { connectOrigins } = require('./csp.cjs')
const { e2eeRuntimeFiles } = require('../scripts/prepare-e2ee-web.cjs')
// The same file features/im/config.ts reads, so the names and local defaults cannot drift apart.
const serverDefaults = require('../features/im/server-defaults.json')

const shellFiles = ['main.cjs', 'shell.cjs', 'origin.cjs', 'protocol.cjs', 'csp.cjs', 'debug-switches.cjs', 'e2ee/vault-host.cjs', 'e2ee/vault-process.mjs', 'e2ee/keyring.cjs', 'e2ee/preload.cjs', 'e2ee/media-ipc.cjs', 'e2ee/media-response.cjs', 'e2ee/file-open-ipc.cjs', 'e2ee/open-policy.cjs', 'e2ee/quarantine.cjs']

async function copyWeb (source, destination) {
  const stat = await fs.lstat(source)
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()))
    throw new Error('The desktop web bundle must contain regular files and directories')
  if (stat.isFile()) {
    await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL)
    return
  }
  await fs.mkdir(destination)
  for (const name of await fs.readdir(source))
    await copyWeb(path.join(source, name), path.join(destination, name))
}

/** The Trusted Types default policy goes first in the page's <head>, before the bundle (csp.cjs). */
async function addTrustedTypes (web) {
  await fs.copyFile(path.join(__dirname, 'trusted-types.js'), path.join(web, 'xim-trusted-types.js'), fs.constants.COPYFILE_EXCL)
  const index = path.join(web, 'index.html')
  const html = await fs.readFile(index, 'utf8')
  const head = html.match(/<head[^>]*>/i)
  if (!head || html.indexOf('<script') < head.index)
    throw new Error('The Web export has no <head> before its scripts')
  const at = head.index + head[0].length
  await fs.writeFile(index, html.slice(0, at) + '<script src="/xim-trusted-types.js"></script>' + html.slice(at))
}

/**
 * The servers the Web build talks to, read the way `features/im/config.ts` reads them: the same
 * EXPO_PUBLIC_* variables (inlined into the export). Lives here, not in csp.cjs, because only
 * staging needs it and server-defaults.json is not shipped with the app.
 *
 * The local 127.0.0.1 defaults are used only for a development build (`dev`, or XIM_DESKTOP_DEV=1):
 * a release staged with a variable missing would get a policy for a server nobody runs, and the
 * export check below cannot catch it when the export was built without the variable too.
 * XIM_DESKTOP_CONNECT_ORIGINS adds origins the server hands out at run time when they are not on
 * those hosts (object storage, LiveKit), separated by commas or spaces.
 */
function desktopServers (env = process.env, { dev = env.XIM_DESKTOP_DEV === '1' } = {}) {
  const servers = {}
  const missing = []
  for (const [key, { env: name, local }] of Object.entries(serverDefaults)) {
    if (!env[name])
      missing.push(name)
    servers[key] = env[name] || local
  }
  if (missing.length && !dev)
    throw Object.assign(new Error(`Set ${missing.join(', ')} to the values of the Web export, or stage a local development build with --dev (XIM_DESKTOP_DEV=1)`), { code: 'XIM_SERVERS_UNSET' })
  return { ...servers, extra: String(env.XIM_DESKTOP_CONNECT_ORIGINS ?? '').split(/[\s,]+/).filter(Boolean) }
}

async function readScripts (directory) {
  const texts = []
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory())
      texts.push(...await readScripts(file))
    else if (entry.isFile() && entry.name.endsWith('.js'))
      texts.push(await fs.readFile(file, 'utf8'))
  }
  return texts
}

/**
 * The page may connect only to the servers its export was built for (csp.cjs): the same
 * EXPO_PUBLIC_* values must be set here, and each must be in the export's code.
 */
async function serverOrigins (source, servers) {
  const scripts = await readScripts(source)
  for (const value of [servers.chat, servers.api, servers.ws]) {
    if (!scripts.some(text => text.includes(value)))
      throw Object.assign(new Error(`The Web export was not built for ${value}; stage with the EXPO_PUBLIC_* values of the export`), { code: 'XIM_SERVERS' })
  }
  return connectOrigins(servers)
}

/** The chat server's URL as the page uses it, http(s) only. */
function chatURL (value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error('The chat server must be an http(s) URL')
  return url.href.replace(/\/$/, '')
}

/** Prepare a new app resource directory; never overwrite an installed/signed app. */
async function stageDesktop ({ webDirectory, outputDirectory, version, servers = desktopServers() }) {
  if (!path.isAbsolute(webDirectory) || !path.isAbsolute(outputDirectory)
    || typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(version))
    throw new Error('Provide absolute directories and an explicit desktop version')
  const source = await fs.realpath(webDirectory)
  const outputParent = await fs.realpath(path.dirname(outputDirectory))
  const output = path.join(outputParent, path.basename(outputDirectory))
  const relative = path.relative(source, output)
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)))
    throw new Error('Desktop staging cannot be inside its source bundle')
  if (!(await fs.stat(path.join(source, 'index.html'))).isFile())
    throw new Error('A completed Web export with index.html is required')
  // Without them the app runs but never finishes setting up encryption (the worker 404s), so refuse here.
  for (const file of e2eeRuntimeFiles) {
    const found = await fs.stat(path.join(source, file)).catch(() => null)
    if (!found?.isFile())
      throw Object.assign(new Error(`The Web export has no ${file}; run scripts/prepare-e2ee-web.cjs before exporting`), { code: 'XIM_E2EE_ASSETS' })
  }
  // mkdir without recursive makes an existing directory an explicit error.
  await fs.mkdir(output)
  try {
    await copyWeb(source, path.join(output, 'web'))
    await addTrustedTypes(path.join(output, 'web'))
    const ximConnect = await serverOrigins(path.join(output, 'web'), servers)
    await fs.mkdir(path.join(output, 'e2ee'))
    for (const file of shellFiles)
      await fs.copyFile(path.join(__dirname, file), path.join(output, file), fs.constants.COPYFILE_EXCL)
    await fs.writeFile(path.join(output, 'package.json'), JSON.stringify({
      // ximChat: where the key vault sends group-key copies (vault-host.cjs), the page's chat server.
      name: 'xim-desktop', productName: 'XIM', version, main: 'main.cjs', private: true, ximConnect, ximChat: chatURL(servers.chat),
    }, null, 2) + '\n', { flag: 'wx' })
  } catch (error) {
    // Only this call's new directory belongs to us; signed or existing output is never removed.
    await fs.rm(output, { recursive: true, force: true })
    throw error
  }
  return output
}

module.exports = { desktopServers, stageDesktop }

if (require.main === module) {
  const args = process.argv.slice(2)
  const dev = args.includes('--dev')
  const [webDirectory, outputDirectory, version, ...extra] = args.filter(arg => arg !== '--dev')
  if (!webDirectory || !outputDirectory || !version || extra.length) {
    process.stderr.write('Usage: node desktop/stage.cjs [--dev] ABSOLUTE_WEB_EXPORT NEW_ABSOLUTE_OUTPUT VERSION\n')
    process.exitCode = 2
  } else {
    Promise.resolve().then(() => stageDesktop({ webDirectory, outputDirectory, version, servers: desktopServers(process.env, { dev: dev || undefined }) })).then(output => {
      process.stdout.write(output + '\n')
    }).catch(error => {
      // Our own refusals (XIM_SERVERS, XIM_E2EE_ASSETS, …) say what to fix; other messages may carry paths.
      if (typeof error?.code === 'string' && error.code.startsWith('XIM_'))
        process.stderr.write(error.message + '\n')
      process.stderr.write('Desktop staging failed; verify the Web export and use a new output directory.\n')
      process.exitCode = 1
    })
  }
}
