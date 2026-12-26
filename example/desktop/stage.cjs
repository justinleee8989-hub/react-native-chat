const fs = require('node:fs/promises')
const path = require('node:path')

const shellFiles = ['main.cjs', 'shell.cjs', 'origin.cjs', 'protocol.cjs', 'debug-switches.cjs', 'e2ee/ipc.cjs', 'e2ee/keyring.cjs', 'e2ee/preload.cjs', 'e2ee/media-ipc.cjs', 'e2ee/media-response.cjs', 'e2ee/file-open-ipc.cjs', 'e2ee/open-policy.cjs']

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

/** Prepare a new app resource directory; never overwrite an installed/signed app. */
async function stageDesktop ({ webDirectory, outputDirectory, version }) {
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
  // mkdir without recursive makes an existing directory an explicit error.
  await fs.mkdir(output)
  try {
    await copyWeb(source, path.join(output, 'web'))
    await fs.mkdir(path.join(output, 'e2ee'))
    for (const file of shellFiles)
      await fs.copyFile(path.join(__dirname, file), path.join(output, file), fs.constants.COPYFILE_EXCL)
    await fs.writeFile(path.join(output, 'package.json'), JSON.stringify({
      name: 'xim-desktop', productName: 'XIM', version, main: 'main.cjs', private: true,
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
    }).catch(() => {
      process.stderr.write('Desktop staging failed; verify the Web export and use a new output directory.\n')
      process.exitCode = 1
    })
  }
}
