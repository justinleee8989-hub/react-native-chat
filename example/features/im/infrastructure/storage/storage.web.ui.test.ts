import { afterEach, expect, it, jest } from '@jest/globals'

const mockDesktop = { isDesktopApp: false }
jest.mock('../../shared/desktop-app', () => Object.defineProperty({}, 'isDesktopApp', { get: () => mockDesktop.isDesktopApp }))

const area = () => {
  const items = new Map<string, string>()
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) }
}
const globals = globalThis as Record<string, unknown>
const saved = { window: globals.window, localStorage: globals.localStorage, sessionStorage: globals.sessionStorage }

function load (desktop: boolean) {
  mockDesktop.isDesktopApp = desktop
  Object.assign(globals, { window: globals, localStorage: area(), sessionStorage: area() })
  return (require('./storage.web') as typeof import('./storage.web')).storage
}

afterEach(() => {
  Object.assign(globals, saved)
})

it('keeps the desktop app\'s login where a restart finds it', async () => {
  const storage = load(true)
  await storage.setItem('session', 'token')
  expect((globals.localStorage as Storage).getItem('session')).toBe('token')
  expect(await storage.getItem('session')).toBe('token')
  await storage.removeItem('session')
  expect(await storage.getItem('session')).toBeNull()
})

it('keeps a browser tab\'s login to that tab', async () => {
  const storage = load(false)
  await storage.setItem('session', 'token')
  expect((globals.sessionStorage as Storage).getItem('session')).toBe('token')
  expect((globals.localStorage as Storage).getItem('session')).toBeNull()
})
