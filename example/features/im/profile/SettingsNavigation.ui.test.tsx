import React from 'react'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { fetchAccountProfile, updateAccountProfile } from '../application/account-profile'
import { profile } from '../application/profile'
import SettingsScreen from './SettingsScreen'

let mockSection = 'profile'
const mockPush = jest.fn()
const mockBack = jest.fn()
const mockReplace = jest.fn()
let mockCanGoBack = false
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual<object>('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }))
jest.mock('expo-router', () => ({ useFocusEffect: () => {}, useNavigationContainerRef: () => ({ isReady: () => false }),
  useRouter: () => ({ back: mockBack, canGoBack: () => mockCanGoBack, replace: mockReplace, push: mockPush }),
  useLocalSearchParams: () => ({ section: mockSection }),
}))
jest.mock('../application/store', () => ({ useOpenIM: () => ({ session: { userID: 'self', imToken: 'token', chatToken: 'chat-token' }, config: { chat: 'https://chat.example.test' } }) }))
jest.mock('../application/profile', () => ({ profile: { self: jest.fn(), blacklist: jest.fn(), updateSelf: jest.fn() } }))
jest.mock('../application/account-profile', () => ({ fetchAccountProfile: jest.fn(), updateAccountProfile: jest.fn(), keptAccountProfile: () => undefined, useKeptAccountProfile: () => {} }))
jest.mock('../application/profile-avatar', () => ({ chooseAvatar: jest.fn() }))
jest.mock('../auth/LoginScreen', () => () => null)
jest.mock('../infrastructure/openim/client', () => ({ getEncryptionSession: jest.fn() }))

beforeEach(() => {
  jest.clearAllMocks()
  mockCanGoBack = false
  mockSection = 'profile'
  jest.mocked(profile.self).mockResolvedValue({ userID: 'self', nickname: '原昵称' })
  jest.mocked(profile.blacklist).mockResolvedValue([])
  jest.mocked(profile.updateSelf).mockResolvedValue(undefined)
  jest.mocked(fetchAccountProfile).mockRejectedValue(new Error('no chat server'))
  jest.mocked(updateAccountProfile).mockResolvedValue(undefined)
})

async function saveChangedNickname () {
  await render(<SettingsScreen />)
  await waitFor(() => expect(screen.getByLabelText('昵称')).toBeTruthy())
  await fireEvent.changeText(screen.getByLabelText('昵称'), '新昵称')
  await fireEvent.press(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(profile.updateSelf).toHaveBeenCalledWith('新昵称', ''))
}

it('replaces to the profile tab after saving when there is no navigation history', async () => {
  await saveChangedNickname()
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(tabs)/me'))
  expect(mockBack).not.toHaveBeenCalled()
})

it('returns with back navigation after saving when history exists', async () => {
  mockCanGoBack = true
  await saveChangedNickname()
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1))
  expect(mockReplace).not.toHaveBeenCalled()
})

it('loads the self email with the active ChatServer session and displays it', async () => {
  jest.mocked(profile.self).mockResolvedValue({ userID: 'self', nickname: '原昵称', email: 'self@example.test' })
  await render(<SettingsScreen />)
  await waitFor(() => expect(screen.getByText('self@example.test')).toBeTruthy())
  expect(profile.self).toHaveBeenCalledWith({
    session: { userID: 'self', imToken: 'token', chatToken: 'chat-token' },
    baseURL: 'https://chat.example.test',
  })
})

it('saves only the bio when only the bio changed, without touching the name', async () => {
  jest.mocked(fetchAccountProfile).mockResolvedValue({
    userID: 'self', email: '', gender: 0, birth: 0, bio: '', birthVisibility: 2,
    allowAddFriend: true, allowCall: 2, allowGroupInvite: 1, allowLastSeen: 2, autoDelete: 0, twoStep: false,
  })
  await render(<SettingsScreen />)
  await waitFor(() => expect(screen.getByLabelText('个人简介')).toBeTruthy())
  await waitFor(() => expect(screen.getByText('个人简介 0/70 字，好友和陌生人都能在你的资料页看到。')).toBeTruthy())
  await fireEvent.changeText(screen.getByLabelText('个人简介'), '  你好  ')
  await fireEvent.press(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(updateAccountProfile).toHaveBeenCalledWith(expect.anything(), 'https://chat.example.test', { bio: '你好' }))
  expect(profile.updateSelf).not.toHaveBeenCalled()
})

it('says the bio, birthday and gender cannot be read once the chat server failed, not while it is read', async () => {
  let fail: (error: Error) => void = () => {}
  jest.mocked(fetchAccountProfile).mockReturnValue(new Promise((_resolve, reject) => {
    fail = reject
  }))
  await render(<SettingsScreen />)
  await waitFor(() => expect(screen.getByDisplayValue('原昵称')).toBeTruthy())
  expect(screen.queryByText('暂时无法读取个人简介、生日和性别，请稍后重试')).toBeNull()
  fail(new Error('no chat server'))
  await waitFor(() => expect(screen.getByText('暂时无法读取个人简介、生日和性别，请稍后重试')).toBeTruthy())
})
