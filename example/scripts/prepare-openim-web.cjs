const { copyFileSync, mkdirSync, cpSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { readPatchedOpenIMWasm } = require('./openim-wasm.cjs')
const assets = path.resolve(__dirname, '../node_modules/@openim/wasm-client-sdk/assets')
const target = path.resolve(__dirname, '../public')
mkdirSync(target, { recursive: true })
// The SDK wasm and its Go runtime come from the patched build; sql.js and the JS bindings from the package.
const patched = readPatchedOpenIMWasm()
writeFileSync(path.join(target, 'openim.wasm'), patched.wasm)
writeFileSync(path.join(target, 'wasm_exec.js'), patched.exec)
copyFileSync(path.join(assets, 'sql-wasm.wasm'), path.join(target, 'sql-wasm.wasm'))
console.log(`OpenIM browser SDK assets prepared (SDK ${patched.lock.commit.slice(0, 8)})`)

// Preserve import.meta.url so the official SDK resolves its database workers.
cpSync(path.resolve(assets, '../lib'), path.join(target, 'openim-sdk'), { recursive: true })
writeFileSync(path.join(target, 'openim-sdk-loader.js'), "import * as SDK from './openim-sdk/index.es.js'\nwindow.OpenIMWebSDK = SDK\n")
