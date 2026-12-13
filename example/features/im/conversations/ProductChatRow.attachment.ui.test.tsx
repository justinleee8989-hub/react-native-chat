import React from 'react'
import { expect, it, jest } from '@jest/globals'
import { render } from '@testing-library/react-native'
import { ProductChatRow } from './ProductChatRow'

jest.mock('@kesha-antonov/react-native-chat', () => ({
  ...jest.requireActual<object>('@kesha-antonov/react-native-chat'),
  useLabels: () => ({ chatListPhoto: '照片', video: '视频', voiceMessage: '语音', chatListFile: '文件', chatListYou: '你' }),
}))
jest.mock('../ui/primitives', () => ({ ProductAvatar: () => null }))
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))

const noop = () => {}
const row = async (lastMessage: object) => {
  const chat = { id: 'g', title: 'QA', kind: 'group', unreadCount: 0, lastMessage: { _id: 'm', text: '', createdAt: Date.now(), user: { _id: 'bob', name: 'Bob' }, ...lastMessage } }
  const view = await render(<ProductChatRow chat={chat as never} selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} />)
  return (view.getByRole('button').props.accessibilityLabel as string).split(', ')[1]
}

it('says an encrypted photo or video is one, though the chat library holds it as a file', async () => {
  expect(await row({ file: { uri: '', name: 'photo.png' }, attachmentKind: 'image' })).toBe('Bob: 照片')
  expect(await row({ file: { uri: '', name: 'clip.mp4' }, attachmentKind: 'video' })).toBe('Bob: 视频')
  expect(await row({ file: { uri: '', name: 'a.pdf' }, attachmentKind: 'file' })).toBe('Bob: a.pdf')
})

it('draws a grey bar where a cached row\'s preview is on its way, and nothing offline', async () => {
  const chat = { id: 'g', title: 'QA', kind: 'group', unreadCount: 0, previewPending: true, lastMessage: { _id: 'g:snapshot', text: '', system: true, createdAt: Date.now(), user: { _id: '' } } }
  const view = await render(<ProductChatRow chat={chat as never} selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} />)
  expect(view.queryByTestId('chat-row-preview-placeholder')).toBeTruthy()
  await view.rerender(<ProductChatRow chat={chat as never} offline selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} />)
  expect(view.queryByTestId('chat-row-preview-placeholder')).toBeNull()
  // The row with its preview has none.
  expect(await row({ text: 'hello' })).toBe('Bob: hello')
})
