import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function configuration (os, userAgent) {
  const scope = { process: { env: {} }, ...(userAgent === undefined ? {} : { navigator: { userAgent } }) }
  const load = file => {
    const module = { exports: {} }
    const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    })
    runInNewContext(outputText, { ...scope, exports: module.exports, module, require: name => {
      if (name === 'react-native') return { Platform: { OS: os } }
      if (name === './shared/desktop-app') return load('./shared/desktop-app.ts')
      if (name === './server-defaults.json') return JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
      throw new Error(`Unexpected dependency ${name}`)
    } })
    return module.exports
  }
  return load('./config.ts')
}

for (const [name, os, userAgent, expected] of [
  ['macOS shell', 'web', 'Mozilla/5.0 XIM-Desktop/1.0.0', 4],
  ['ordinary Mac browser', 'web', 'Mozilla/5.0 (Macintosh)', 5],
  ['browser SSR', 'web', undefined, 5],
  ['unrelated desktop-looking token', 'web', 'OtherXIM-Desktop/1.0.0', 5],
  ['iOS', 'ios', undefined, 1],
  ['Android', 'android', undefined, 2],
]) {
  test(`${name} uses its OpenIM SDK platform identity`, () => {
    assert.equal(configuration(os, userAgent).platformID, expected)
  })
}
