import init, * as wasm from './vendor/xim_e2ee.js'
import { serveKeys } from '../../../features/im/infrastructure/e2ee/web/keys-worker.ts'

serveKeys(globalThis, () => init(), wasm)
