const fs = require('node:fs/promises')
const path = require('node:path')

const { connectOrigins, desktopServers } = require('./csp.cjs')

const shellFiles = ['main.cjs', 'shell.cjs', 'origin.cjs', 'protocol.cjs', 'csp.cjs', 'debug-switches.cjs', 'e2ee/ipc.cjs', 'e2ee/keyring.cjs', 'e2ee/preload.cjs', 'e2ee/media-ipc.cjs', 'e2ee/media-response.cjs', 'e2ee/file-open-ipc.cjs', 'e2ee/open-policy.cjs']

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

/** E2EE files the app loads at fixed paths (product-session.ts, call.ts, media-player.ts); made by scripts/prepare-e2ee-web.cjs. */
const e2eeFiles = ['manifest.json', 'keys-worker.js', 'livekit-worker.js', 'media/player.html'].map(file => `xim-e2ee/v9/${file}`)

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
  for (const file of e2eeFiles) {
    const found = await fs.stat(path.join(source, file)).catch(() => null)
    if (!found?.isFile())
      throw Object.assign(new Error(`The Web export has no ${file}; run scripts/prepare-e2ee-web.cjs before exporting`), { code: 'XIM_E2EE_ASSETS' })
  }
  // mkdir without recursive makes an existing directory an explicit error.
  await fs.mkdir(output)
  try {
    await copyWeb(source, path.join(output, 'web'))
    const ximConnect = await serverOrigins(path.join(output, 'web'), servers)
    await fs.mkdir(path.join(output, 'e2ee'))
    for (const file of shellFiles)
      await fs.copyFile(path.join(__dirname, file), path.join(output, file), fs.constants.COPYFILE_EXCL)
    await fs.writeFile(path.join(output, 'package.json'), JSON.stringify({
      name: 'xim-desktop', productName: 'XIM', version, main: 'main.cjs', private: true, ximConnect,
    }, null, 2) + '\n', { flag: 'wx' })
  } catch (error) {
    // Only this call's new directory belongs to us; signed or existing output is never removed.
    await fs.rm(output, { recursive: true, force: true })
    throw error
  }
  return output
}

module.exports = { stageDesktop }

if (require.main === module) {
  const [webDirectory, outputDirectory, version, ...extra] = process.argv.slice(2)
  if (!webDirectory || !outputDirectory || !version || extra.length) {
    process.stderr.write('Usage: node desktop/stage.cjs ABSOLUTE_WEB_EXPORT NEW_ABSOLUTE_OUTPUT VERSION\n')
    process.exitCode = 2
  } else {
    stageDesktop({ webDirectory, outputDirectory, version }).then(output => {
      process.stdout.write(output + '\n')
    }).catch(error => {
      if (error?.code === 'XIM_SERVERS')
        process.stderr.write(error.message + '\n')
      process.stderr.write('Desktop staging failed; verify the Web export and use a new output directory.\n')
      process.exitCode = 1
    })
  }
}
