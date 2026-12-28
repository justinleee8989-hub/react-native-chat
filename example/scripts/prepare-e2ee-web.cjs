const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { requireE2eeAssetLock } = require('./e2ee-asset-lock.cjs')
const prepareLiveKitWorker = require('./e2ee-livekit-worker.cjs')

const root = path.resolve(__dirname, '..')
const moduleRoot = path.join(root, 'modules/xim-e2ee')
const keysEntry = path.join(moduleRoot, 'web/keys-worker-entry.mjs')
const vaultEntry = path.join(moduleRoot, 'web/vault-entry.mjs')
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const inside = (parent, file) => {
  const relative = path.relative(parent, file)
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}
const targetName = file => path.relative(root, file).replace(/\.(?:ts|mjs)$/, '.js').split(path.sep).join('/')

/**
 * Where the Web export serves the E2EE assets, and the files the app loads from there at fixed paths
 * (product-session.ts, call.ts, media-player.ts; the desktop key vault, desktop/e2ee/vault-process.mjs,
 * through the paths stage.cjs records as ximVault). desktop/stage.cjs refuses an export without them.
 * v9 is the E2EE protocol of web/assets.lock.json; the page's own paths must change with it.
 */
const e2eeWebDirectory = 'xim-e2ee/v9'
const vendor = 'modules/xim-e2ee/web/vendor/'
/** The key vault's code and the wasm key functions it loads, in the Web export. */
const e2eeVault = { module: `${e2eeWebDirectory}/vault.js`, wasm: `${e2eeWebDirectory}/${vendor}xim_e2ee_bg.wasm` }
const e2eeRuntimeFiles = ['manifest.json', 'keys-worker.js', 'livekit-worker.js', 'media/player.html', 'package.json']
  .map(file => `${e2eeWebDirectory}/${file}`).concat(e2eeVault.module, e2eeVault.wasm)

async function prepare () {
  const lock = requireE2eeAssetLock(JSON.parse(await fs.readFile(path.join(moduleRoot, 'web/assets.lock.json'), 'utf8')))
  const ts = require('typescript')
  const wasmDirectory = process.env.XIM_E2EE_WASM_ASSETS
  if (!wasmDirectory)
    throw new Error('Set XIM_E2EE_WASM_ASSETS to the freshly generated wasm-bindgen output directory')
  const output = path.join(root, 'public', e2eeWebDirectory)
  const parent = path.dirname(output)
  await fs.mkdir(parent, { recursive: true })
  try {
    await fs.lstat(output)
    throw new Error('The E2EE output already exists; select and remove that generated directory before preparing a new build')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const temporary = await fs.mkdtemp(path.join(parent, `.${path.basename(output)}-`))
  let published = false
  try {
    const outputs = new Map()
    outputs.set('livekit-worker.js', await prepareLiveKitWorker(root, lock.livekit))
    for (const name of ['xim_e2ee.js', 'xim_e2ee_bg.wasm']) {
      const file = await fs.realpath(path.join(wasmDirectory, name))
      if (!inside(await fs.realpath(wasmDirectory), file)) throw new Error('Keys asset escapes its build directory')
      outputs.set(vendor + name, await fs.readFile(file))
    }
    // Compile only the explicit worker graph, preserving native browser ESM and
    // import.meta.url. Bare imports, dynamic imports and paths escaping example
    // are rejected rather than delegated to a CDN or renderer loader.
    const visited = new Set()
    const compile = async file => {
      file = await fs.realpath(file)
      if (!inside(root, file)) throw new Error('Worker dependency escapes the application source')
      if (visited.has(file)) return
      visited.add(file)
      const source = await fs.readFile(file, 'utf8')
      const emitted = ts.transpileModule(source, { fileName: file, reportDiagnostics: true, compilerOptions: {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, isolatedModules: true,
        verbatimModuleSyntax: false, sourceMap: false, removeComments: false,
      } })
      if (emitted.diagnostics?.some(item => item.category === ts.DiagnosticCategory.Error))
        throw new Error('Worker source transpilation failed: ' + path.relative(root, file))
      const ast = ts.createSourceFile(file + '.js', emitted.outputText, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS)
      const imports = []
      const visit = node => {
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
          throw new Error('Dynamic worker imports require an explicit bundled adapter')
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
          if (!ts.isStringLiteral(node.moduleSpecifier)) throw new Error('Invalid worker module reference')
          imports.push(node.moduleSpecifier)
        }
        ts.forEachChild(node, visit)
      }
      visit(ast)
      let outputText = emitted.outputText
      const replacements = []
      for (const specifier of imports) {
        const value = specifier.text
        if (!value.startsWith('./') && !value.startsWith('../')) throw new Error('Unbundled worker dependency: ' + value)
        const resolved = path.resolve(path.dirname(file), value)
        if ((file === keysEntry || file === vaultEntry) && value.startsWith('./vendor/')) {
          if (value !== './vendor/xim_e2ee.js') throw new Error('Unexpected worker vendor')
          continue
        }
        if (!/\.(?:ts|mjs|js)$/.test(resolved)) throw new Error('Worker imports require explicit file extensions: ' + value)
        await compile(resolved)
        let relative = path.posix.relative(path.posix.dirname(targetName(file)), targetName(resolved))
        if (!relative.startsWith('.')) relative = './' + relative
        replacements.push({ start: specifier.getStart(ast), end: specifier.end, text: JSON.stringify(relative) })
      }
      for (const item of replacements.sort((left, right) => right.start - left.start))
        outputText = outputText.slice(0, item.start) + item.text + outputText.slice(item.end)
      outputs.set(targetName(file), Buffer.from(outputText))
    }
    await compile(keysEntry)
    // The desktop key vault (desktop/e2ee/vault-process.mjs) imports these as Node ES modules.
    await compile(vaultEntry)
    const mediaRoot = path.join(moduleRoot, 'web/media')
    await compile(path.join(mediaRoot, 'player-entry.mjs'))
    await compile(path.join(mediaRoot, 'service-worker-entry.mjs'))
    for (const name of ['player.html', 'player.css'])
      outputs.set('media/' + name, await fs.readFile(path.join(mediaRoot, name)))
    outputs.set('media/player-entry.js', Buffer.from("import '../modules/xim-e2ee/web/media/player-entry.js'\n"))
    outputs.set('media/service-worker.js', Buffer.from("import '../modules/xim-e2ee/web/media/service-worker-entry.js'\n"))
    outputs.set('keys-worker.js', Buffer.from("import './modules/xim-e2ee/web/keys-worker-entry.js'\n"))
    outputs.set('vault.js', Buffer.from("export * from './modules/xim-e2ee/web/vault-entry.js'\n"))
    outputs.set('package.json', Buffer.from('{ "type": "module" }\n'))
    for (const [name, bytes] of outputs) {
      const destination = path.join(temporary, name)
      await fs.mkdir(path.dirname(destination), { recursive: true })
      await fs.writeFile(destination, bytes)
    }
    const manifest = { schema: 2, protocol: lock.protocol,
      sha256: Object.fromEntries([...outputs].map(([name, bytes]) => [name, digest(bytes)])),
    }
    await fs.writeFile(path.join(temporary, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
    await fs.rename(temporary, output)
    published = true
    console.log('Prepared fixed E2EE worker assets: ' + output)
  } finally {
    if (!published) await fs.rm(temporary, { recursive: true, force: true })
  }
}
module.exports = { e2eeRuntimeFiles, e2eeVault, e2eeWebDirectory }

if (require.main === module)
  prepare().catch(error => { console.error(error.message); process.exitCode = 1 })
