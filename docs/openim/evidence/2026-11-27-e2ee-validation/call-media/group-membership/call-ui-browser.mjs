import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Test-only driver. It opens actual product pages, without importing application
// stores or replacing login, encryption, SDK, or keyring implementations.
export async function openUI({ profile, desktop = false, onRequest = () => {} }) {
  await fs.mkdir(profile, { recursive: true })
  await fs.rm(path.join(profile, 'DevToolsActivePort'), { force: true })
  const env = { ...process.env, XIM_QA_UI_PROFILE: profile }
  delete env.ELECTRON_RUN_AS_NODE
  const executable = desktop
    ? '/private/tmp/xim-e2ee-electron-37-20261127/Electron.app/Contents/MacOS/Electron'
    : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const args = desktop ? ['/private/tmp/xim-e2ee-call-desktop-entry.cjs'] : [
    '--headless=new', '--disable-features=AudioServiceSandbox', '--enable-logging=stderr', '--vmodule=*audio*=1', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack/synthetic-call-speech.wav', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-extensions', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank',
  ]
  const diagnostics = await fs.open(path.join(profile,'chromium.private.log'),'wx',0o600)
  const child = spawn(executable, args, { env, stdio: ['ignore', 'ignore', diagnostics.fd] })
  await diagnostics.close()
  let exited = false
  let exitState
  const ended = once(child, 'exit').then(([code,signal]) => { exited = true; exitState={code,signal} })
  let socket
  let next = 0
  let sessionId
  const pending = new Map()
  const exceptions = []
  const navigation = []
  const failures = []
  const closeCalls = []
  const rpc = (method, params = {}, attached = true) => new Promise((resolve, reject) => {
    const id = ++next
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('UI protocol timeout: ' + method)) }, 30000)
    pending.set(id, { resolve, reject, timer })
    socket.send(JSON.stringify({ id, method, params, ...(attached && sessionId ? { sessionId } : {}) }))
  })
  const stop = async () => {
    if (socket?.readyState === WebSocket.OPEN) {
      try { await Promise.race([rpc('Browser.close', {}, false).catch(() => {}), ended, delay(2000)]) } catch {}
      socket.close()
    }
    for (const task of pending.values()) { clearTimeout(task.timer); task.reject(new Error('Owned UI closed')) }
    pending.clear()
    if (!exited) {
      child.kill('SIGTERM')
      await Promise.race([ended, delay(10000)])
      if (!exited) { child.kill('SIGKILL'); await ended }
    }
  }
  try {
    let active
    for (let index = 0; index < 200; index++) {
      assert.ok(!exited, 'Owned UI exited during startup')
      try { active = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); break } catch {}
      await delay(100)
    }
    assert.ok(active, 'Owned UI debugging endpoint did not start')
    socket = new WebSocket('ws://127.0.0.1:' + active[0] + active[1])
    const connected = new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', reject, { once: true })
    })
    socket.addEventListener('message', event => {
      const value = JSON.parse(event.data)
      if (value.id) {
        const task = pending.get(value.id)
        if (!task) return
        pending.delete(value.id); clearTimeout(task.timer)
        if (value.error) task.reject(new Error('UI protocol failed: ' + value.error.code))
        else task.resolve(value.result)
      } else if (value.method === 'Runtime.exceptionThrown') {
        // Do not persist error descriptions, which can contain synthetic keys.
        exceptions.push({ line: value.params.exceptionDetails.lineNumber })
      } else if (value.method === 'Runtime.bindingCalled' && value.params.name === '__ximQaCloseTrace') {
        closeCalls.push(value.params.payload)
      } else if (value.method === 'Page.frameNavigated' && !value.params.frame.parentId) {
        const url = new URL(value.params.frame.url)
        navigation.push({ origin: url.origin, path: url.pathname })
      } else if (value.method === 'Network.loadingFailed' && value.params.type === 'Document') {
        failures.push({ error: value.params.errorText, canceled: value.params.canceled })
      } else if (value.method === 'Network.requestWillBeSent') {
        onRequest(value.params.request)
      }
    })
    await connected
    let targetId
    if (desktop) {
      for (let index = 0; index < 200; index++) {
        const { targetInfos } = await rpc('Target.getTargets', {}, false)
        targetId = targetInfos.find(target => target.type === 'page' && target.url.startsWith('app://xim/'))?.targetId
        if (targetId) break
        await delay(100)
      }
      assert.ok(targetId, 'Actual desktop product window did not open')
    } else ({ targetId } = await rpc('Target.createTarget', { url: 'about:blank' }, false))
    ;({ sessionId } = await rpc('Target.attachToTarget', { targetId, flatten: true }, false))
    await rpc('Runtime.enable')
    await rpc('Page.enable')
    await rpc('Network.enable', { maxPostDataSize: 4096 })
    await rpc('Emulation.setDeviceMetricsOverride',{width:1440,height:1200,deviceScaleFactor:1,mobile:false})
    const evaluate = async expression => {
      const result = await rpc('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error('UI page operation failed')
      return result.result.value
    }
    const wait = async (expression, label, timeout = 90000) => {
      const end = Date.now() + timeout
      do {
        // Read-only readiness queries may race a document replacement.
        try { if (await evaluate(expression)) return } catch (error) {
          if (Date.now() >= end) throw error
        }
        await delay(250)
      } while (Date.now() < end)
      throw new Error('UI condition timed out: ' + label)
    }
    const visible = "element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[aria-hidden=\"true\"]')"
    const buttons = labels => `Array.from(document.querySelectorAll('[role="button"],button')).filter(element => ${visible} && ${JSON.stringify(labels)}.includes(element.getAttribute('aria-label') || element.innerText.trim()))`
    const button = async (labels, label, scope) => {
      const select = scope ? `${buttons(labels)}.filter(element => element.closest(${JSON.stringify(scope)}))` : buttons(labels)
      await wait(`(${select}).some(element => !element.disabled && element.getAttribute('aria-disabled') !== 'true')`, label)
      const point = await evaluate(`(() => { const rows = ${select}; const enabled = rows.filter(element => !element.disabled && element.getAttribute('aria-disabled') !== 'true'); if(enabled.length!==1)throw Error('Ambiguous UI button'); const element=enabled[0];element.scrollIntoView({block:'center'});const r=element.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2} })()`)
      await rpc('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
      await rpc('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
    }
    const field = async (labels, value) => {
      const select = `Array.from(document.querySelectorAll('input,textarea')).filter(element => ${visible} && ${JSON.stringify(labels)}.includes(element.getAttribute('aria-label')) && !element.disabled && !element.readOnly)`
      await wait(`(${select}).length===1`, 'editable field')
      await evaluate(`(() => {const element=(${select})[0];element.focus();const proto=element.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(element,${JSON.stringify(value)});element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)
    }
    const text = labels => `(${JSON.stringify(labels)}).some(value => document.body.innerText.includes(value))`
    return {
      rpc, evaluate, wait, button, field, text, buttons, exceptions, navigation, failures, closeCalls, stop,
      exitState: () => exitState,
      targets: async () => (await rpc('Target.getTargets', {}, false)).targetInfos.map(x => ({type:x.type,url:x.url.split('?')[0]})),
      navigate: url => rpc('Page.navigate', { url }),
      async screenshot(file) {
        const shot = await rpc('Page.captureScreenshot', { format: 'png' })
        await fs.writeFile(file, Buffer.from(shot.data, 'base64'), { flag: 'wx' })
      },
    }
  } catch (error) { await stop(); throw error }
}
