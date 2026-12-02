import { beforeEach, expect, it, jest } from '@jest/globals'
import { captureOpenIMSession } from '../../application/store'
import { getEncryptionSession } from '../openim/client'
import type { E2EETransport } from './api-transport'
import { loadContactSafety } from './contact-safety'

jest.mock('../../application/store', () => ({ captureOpenIMSession: jest.fn() }))
jest.mock('../openim/client', () => ({ getEncryptionSession: jest.fn() }))
const safety = jest.fn<Awaited<ReturnType<typeof getEncryptionSession>>['actions']['contactSafety']>()
const owner = { actions: { contactSafety: safety } } as unknown as Awaited<ReturnType<typeof getEncryptionSession>>
const fresh = (): E2EETransport => ({ session: { userID: 'alice', chatToken: 'fixture', imToken: 'fixture' }, baseURL: 'https://chat.test', current: () => true })

beforeEach(() => {
  jest.resetAllMocks()
  jest.mocked(captureOpenIMSession).mockReturnValue(() => true)
  jest.mocked(getEncryptionSession).mockResolvedValue(owner)
})

it('rejects a stale page before requesting an account owner', async () => {
  await expect(loadContactSafety({ ...fresh(), current: () => false }, 'bob')).rejects.toThrow('account changed')
  expect(getEncryptionSession).not.toHaveBeenCalled()
})

it('does not send the confirmation after credentials change while acquiring the owner', async () => {
  const auth = fresh()
  jest.mocked(getEncryptionSession).mockImplementationOnce(async () => {
    auth.session.imToken = 'replacement'
    return owner
  })
  await expect(loadContactSafety(auth, 'bob', 'proof')).rejects.toThrow('account changed')
  expect(safety).not.toHaveBeenCalled()
})

it('passes a bound action guard while retaining the account owner lifetime', async () => {
  const auth = fresh()
  const state = { decimal: '1'.repeat(60), qrPayload: 'xim://safety/1/' + 'a'.repeat(64), changed: false, verified: false, previouslyVerified: false }
  safety.mockResolvedValue(state)
  await expect(loadContactSafety(auth, 'bob')).resolves.toEqual(state)
  const current = safety.mock.calls[0][2]!
  expect(current()).toBe(true)
  auth.baseURL = 'https://other.test'
  expect(current()).toBe(false)
  expect(jest.mocked(getEncryptionSession).mock.calls[0][0].current()).toBe(true)
})
