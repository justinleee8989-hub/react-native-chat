import { beforeEach, expect, it, jest } from '@jest/globals'

const mockPlay = jest.fn()
const mockStop = jest.fn()
let mockDownload: () => Promise<{ localUri: string | null, uri: string }>

jest.mock('../../../modules/xim-sound', () => ({
  __esModule: true,
  default: { play: async (...args: unknown[]) => mockPlay(...args), stop: async (...args: unknown[]) => mockStop(...args) },
}))
jest.mock('expo-asset', () => ({ Asset: { fromModule: () => ({ downloadAsync: () => mockDownload() }) } }))
jest.mock('./sound-sources', () => ({ soundSources: { ringtone: 1, notice: 2 } }))

const flush = async () => {
  for (let i = 0; i < 5; i++)
    await Promise.resolve()
}

beforeEach(() => {
  jest.resetModules()
  jest.clearAllMocks()
  mockDownload = async () => ({ localUri: 'file:///app/ringtone.wav', uri: 'asset://ringtone' })
})

it('plays and stops a sound natively on iOS, from its local file', async () => {
  const sound = require('./sound.ios') as typeof import('./sound.ios')
  sound.playSound('ringtone', true)
  await flush()
  expect(mockPlay).toHaveBeenCalledWith('ringtone', 'file:///app/ringtone.wav', true)
  sound.stopSound('ringtone')
  expect(mockStop).toHaveBeenCalledWith('ringtone')
})

it('does not start a sound stopped before its file was ready', async () => {
  let ready!: (asset: { localUri: string, uri: string }) => void
  mockDownload = () => new Promise(resolve => {
    ready = resolve
  })
  const sound = require('./sound.ios') as typeof import('./sound.ios')
  sound.playSound('ringtone', true)
  sound.stopSound('ringtone')
  ready({ localUri: 'file:///app/ringtone.wav', uri: 'asset://ringtone' })
  await flush()
  expect(mockPlay).not.toHaveBeenCalled()
  expect(mockStop).toHaveBeenCalledWith('ringtone')
})
