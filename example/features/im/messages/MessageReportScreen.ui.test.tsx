import React from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { useOpenIM } from '../application/store'
import type { ReportDraft } from '../infrastructure/e2ee/group-keys/report'
import { getEncryptionSession } from '../infrastructure/openim/client'
import MessageReportScreen from './MessageReportScreen'

jest.mock('expo-router', () => ({ useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]) }))
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en-US' }], useLocales: () => [{ languageTag: 'en-US' }] }))
jest.mock('../application/store', () => ({ useOpenIM: jest.fn(), captureOpenIMSession: () => () => true }))
jest.mock('../auth/LoginScreen', () => () => null)
jest.mock('../ui/ProductPage', () => ({ ProductPage: ({ children }: any) => children, ProductInset: ({ children }: any) => children }))
jest.mock('../infrastructure/openim/client', () => ({ getEncryptionSession: jest.fn() }))
const draft = { preview: 'original signed text', attachment: false } as ReportDraft
const reportDraft = jest.fn<(id: string, messageID: string, current: () => boolean) => Promise<ReportDraft>>()
const report = jest.fn<(draft: ReportDraft, reason: string, current: () => boolean) => Promise<string>>()
let changeState: (state: AppStateStatus) => void
beforeEach(() => {
  AppState.currentState = 'active'
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    changeState = listener
    return { remove: jest.fn() }
  })
  jest.mocked(useOpenIM).mockReturnValue({ session: { userID: 'bob', chatToken: 'fixture' }, config: { chat: 'https://chat.test' } } as ReturnType<typeof useOpenIM>)
  jest.mocked(getEncryptionSession).mockResolvedValue({ actions: { reportDraft, report } } as never)
  reportDraft.mockReset().mockResolvedValue(draft)
  report.mockReset().mockResolvedValue('a'.repeat(64))
})
it('shows original content and requires explicit confirmation before sharing it', async () => {
  await render(<MessageReportScreen id='sg_team' messageID='original' />)
  expect(await screen.findByText('original signed text')).toBeTruthy()
  expect(report).not.toHaveBeenCalled()
  await fireEvent.changeText(screen.getByLabelText('Reason for reporting'), 'review')
  await fireEvent.press(screen.getByRole('button', { name: 'Continue report' }))
  expect(report).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and submit report' }))
  expect(await screen.findByText('Report submitted.')).toBeTruthy()
  expect(report).toHaveBeenCalledTimes(1)
})
it('discards a late preview after backgrounding and never submits automatically', async () => {
  let finish!: (value: ReportDraft) => void
  reportDraft.mockImplementation(() => new Promise(resolve => {
    finish = resolve
  }))
  await render(<MessageReportScreen id='sg_team' messageID='original' />)
  await act(() => {
    AppState.currentState = 'background'
    changeState('background')
  })
  await act(async () => {
    finish(draft)
  })
  expect(screen.queryByText('original signed text')).toBeNull()
  expect(report).not.toHaveBeenCalled()
})
