import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// The app lock with its storage kept between "launches": each load() is the app started again.
const compile = url => ts.transpileModule(readFileSync(url, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
function memory () {
  const map = new Map()
  return { map, getItem: async key => map.get(key) ?? null, setItem: async (key, value) => { map.set(key, value) }, removeItem: async key => { map.delete(key) } }
}
function load (disk, clock) {
  const modules = {}
  const loadFile = relative => {
    const url = new URL(relative, import.meta.url)
    if (modules[url]) return modules[url]
    const module = { exports: {} }
    modules[url] = module.exports
    runInNewContext(compile(url), {
      exports: module.exports, module, Promise, JSON, Math, Map, Set, Error,
      Date: { now: () => clock.now },
      require: name => {
        if (name === 'react-native') return { AppState: { addEventListener: () => {} } }
        if (name === 'react') return { useSyncExternalStore: () => undefined, useEffect: () => {}, useState: v => [v, () => {}] }
        if (name === '@react-native-async-storage/async-storage') return { default: disk.plain, __esModule: true }
        if (name === 'expo-crypto') return { CryptoDigestAlgorithm: { SHA256: 'SHA256' }, randomUUID, digestStringAsync: async (_a, value) => createHash('sha256').update(value).digest('hex') }
        if (name.endsWith('/storage/sealed-storage')) return { secretStorage: disk.sealed }
        if (name.endsWith('/storage/moving-sealed-storage')) return loadFile('../infrastructure/storage/moving-sealed-storage.ts')
        if (name.endsWith('/shared/value-store')) return loadFile('../shared/value-store.ts')
        throw new Error(`Unexpected dependency ${name}`)
      },
    })
    return module.exports
  }
  return loadFile('./app-lock.ts')
}
const settle = () => new Promise(resolve => setImmediate(resolve))

test('wrong tries survive a restart and each one past five waits longer', async () => {
  const disk = { plain: memory(), sealed: memory() }
  const clock = { now: 1_000_000 }
  let lock = load(disk, clock)
  lock.startAppLock()
  await settle()
  await lock.setAppLockCode('1234')
  for (let i = 0; i < 5; i++)
    assert.equal(await lock.unlockApp('0000'), false)
  assert.equal(await lock.unlockApp('1234'), false, 'waiting after five wrong codes')
  // The app is killed and opened again: still waiting.
  await settle()
  lock = load(disk, clock)
  lock.startAppLock()
  await settle()
  assert.equal(await lock.unlockApp('1234'), false)
  clock.now += 30_000
  assert.equal(await lock.unlockApp('0000'), false)
  clock.now += 30_000
  assert.equal(await lock.unlockApp('1234'), false, 'the sixth wrong code waits a minute')
  clock.now += 30_000
  assert.equal(await lock.unlockApp('1234'), true)
  await settle()
  assert.equal(disk.sealed.map.has('openim.product.app-lock.tries'), false)
})

test('the settings are kept sealed, not in plain storage, and an old plain entry moves over', async () => {
  const disk = { plain: memory(), sealed: memory() }
  const clock = { now: 5 }
  const lock = load(disk, clock)
  lock.startAppLock()
  await settle()
  await lock.setAppLockCode('4321')
  await settle()
  assert.equal(disk.plain.map.size, 0)
  assert.ok(disk.sealed.map.get('openim.product.app-lock'))
  const old = { plain: memory(), sealed: memory() }
  old.plain.map.set('openim.product.app-lock', disk.sealed.map.get('openim.product.app-lock'))
  const restarted = load(old, clock)
  restarted.startAppLock()
  await settle()
  await settle()
  assert.equal(await restarted.unlockApp('4321'), true)
  assert.equal(old.plain.map.size, 0)
})

test('waits grow from 30 s and stop at an hour', () => {
  const lock = load({ plain: memory(), sealed: memory() }, { now: 0 })
  assert.deepEqual([4, 5, 6, 7, 20].map(lock.waitAfter), [0, 30_000, 60_000, 120_000, 3_600_000])
})
