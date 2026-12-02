import React from 'react'
import { expect, it, jest } from '@jest/globals'
import type { IMessage, InputToolbarProps } from '@kesha-antonov/react-native-chat'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { translatorFor } from '../../i18n'
import { ProductError } from '../../shared/product-error'
import type { useProductChatTheme } from '../../ui/ProductChatTheme'
import { chatStoreError, renderChatInputToolbar } from './inputToolbar'

jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'zh-CN' }], useLocales: () => [{ languageTag: 'zh-CN' }] }))
jest.mock('../ProductInputToolbar', () => {
  const { Text } = require('react-native')
  return { ProductInputToolbar: () => <Text>composer</Text> }
})

const tr = translatorFor('zh')
const theme = { colors: { dayPillText: '#6B6B76' } } as unknown as ReturnType<typeof useProductChatTheme>
const props = {} as InputToolbarProps<IMessage>

it('replaces the composer with a setup prompt while this device has no encryption identity', async () => {
  const setUp = jest.fn()
  const Toolbar = renderChatInputToolbar({ accessNotice: '', encryptionOff: true, onSetUpEncryption: setUp, theme, tr })
  await render(<>{Toolbar(props)}</>)
  expect(screen.getByText('本设备还没开启加密')).toBeTruthy()
  expect(screen.queryByText('composer')).toBeNull()
  await fireEvent.press(screen.getByRole('button', { name: '去开启' }))
  expect(setUp).toHaveBeenCalledTimes(1)
})

it('keeps the composer once encryption is ready, and an access notice still wins over the prompt', async () => {
  const ready = renderChatInputToolbar({ accessNotice: '', encryptionOff: false, onSetUpEncryption: jest.fn(), theme, tr })
  await render(<>{ready(props)}</>)
  expect(screen.getByText('composer')).toBeTruthy()
  const blocked = renderChatInputToolbar({ accessNotice: 'access.notMember', encryptionOff: true, onSetUpEncryption: jest.fn(), theme, tr })
  await render(<>{blocked(props)}</>)
  expect(screen.queryByText('本设备还没开启加密')).toBeNull()
})

it('leaves the missing device setup to the prompt and keeps every other chat error', () => {
  const setupRequired = new ProductError('e2ee.deviceSetupRequired')
  expect(chatStoreError(setupRequired, true)).toBe('')
  expect(chatStoreError(setupRequired, false)).toBe(setupRequired)
  const other = new Error('offline')
  expect(chatStoreError(other, true)).toBe(other)
})
