const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

/** iOS and Android run XIM's own OpenIM core (github.com/justinleee8989-hub/openim-sdk-core,
 * the native branch follows the core version @openim/rn-client-sdk was made for). The patched
 * @openim/rn-client-sdk asks for OpenIMSDKCore / io.openim:core-sdk 3.8.3-xim.1, which only this
 * vendor directory provides: a local pod (app.json extraPods) and a local Maven repository
 * (plugins/withOpenIMNativeCore.cjs).
 */
const version = '3.8.3-xim.1'
const vendor = path.resolve(__dirname, '../vendor/openim-native')
const lockFile = path.join(vendor, 'lock.json')
const framework = path.join(vendor, 'ios/OpenIMCore.xcframework')
const aar = path.join(vendor, `android/io/openim/core-sdk/${version}/core-sdk-${version}.aar`)

function files (directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .flatMap(entry => entry.isDirectory()
      ? files(path.join(directory, entry.name))
      : [path.join(directory, entry.name)])
    .sort()
}

// One digest over every file of the framework, by relative path, so a changed or missing slice shows.
function frameworkDigest () {
  const hash = crypto.createHash('sha256')
  for (const file of files(framework))
    hash.update(path.relative(framework, file)).update('\0').update(fs.readFileSync(file))
  return hash.digest('hex')
}

const aarDigest = () => crypto.createHash('sha256').update(fs.readFileSync(aar)).digest('hex')

function verifyOpenIMNative () {
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'))
  if (lock.version !== version || frameworkDigest() !== lock.xcframeworkSha256 || aarDigest() !== lock.aarSha256)
    throw new Error('The vendored OpenIM native core does not match vendor/openim-native/lock.json')
  return lock
}

const pom = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>io.openim</groupId>
  <artifactId>core-sdk</artifactId>
  <version>${version}</version>
  <packaging>aar</packaging>
</project>
`

/** Vendors a build: `node scripts/openim-native.cjs <openim-sdk-core checkout>` after gomobile
 * wrote build/OpenIMCore.xcframework and build/open_im_sdk.aar there (see lock.json for flags).
 */
function vendorBuild (checkout) {
  const { execFileSync } = require('node:child_process')
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim()
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error('Commit the SDK change before vendoring its build')
  fs.rmSync(framework, { recursive: true, force: true })
  fs.cpSync(path.join(checkout, 'build/OpenIMCore.xcframework'), framework, { recursive: true })
  fs.mkdirSync(path.dirname(aar), { recursive: true })
  fs.copyFileSync(path.join(checkout, 'build/open_im_sdk.aar'), aar)
  fs.writeFileSync(aar.replace(/\.aar$/, '.pom'), pom)
  const lock = {
    version,
    repository: 'https://github.com/justinleee8989-hub/openim-sdk-core',
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    commit: git('rev-parse', 'HEAD'),
    build: {
      ios: 'gomobile bind -trimpath -ldflags "-s -w" -o build/OpenIMCore.xcframework -target=ios ./open_im_sdk/ ./open_im_sdk_callback/',
      android: 'gomobile bind -androidapi 21 -trimpath -ldflags=\'-s -w -extldflags "-Wl,--gc-sections,--as-needed,-z,max-page-size=16384"\' -o build/open_im_sdk.aar -target=android ./open_im_sdk/ ./open_im_sdk_callback/',
    },
    xcframeworkSha256: frameworkDigest(),
    aarSha256: aarDigest(),
  }
  fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + '\n')
  console.log(`Vendored OpenIM native core ${lock.commit}`)
}

if (require.main === module) {
  const [checkout] = process.argv.slice(2)
  if (!checkout) throw new Error('Usage: node scripts/openim-native.cjs <openim-sdk-core checkout>')
  vendorBuild(path.resolve(checkout))
}

module.exports = { verifyOpenIMNative }
