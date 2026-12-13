import React from 'react'
import { StyleSheet, View } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import { productPalette } from '../ui/tokens'
import { ChatRowSwipeContext, useChatRowSwipeGroup } from './chat-row-swipe'
import { ProductChatRow } from './ProductChatRow'

jest.mock('@kesha-antonov/react-native-chat', () => ({
  ...jest.requireActual<object>('@kesha-antonov/react-native-chat'),
  useLabels: () => ({}),
  getChatPreview: (chat: { lastMessage?: { text?: string } }) => ({ text: chat.lastMessage?.text ?? '' }),
}))
jest.mock('../ui/primitives', () => ({ ProductAvatar: () => null }))
let mockDesktop = false
jest.mock('../ui/preferences', () => ({
  ...jest.requireActual<object>('../ui/preferences'),
  useProductLayout: () => ({ desktop: mockDesktop, phonePreview: false }),
}))
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))

const noop = () => {}

it('reads the whole row to a screen reader: name, preview, time and unread count', async () => {
  const chat = {
    id: 'bob',
    title: 'Bob',
    unreadCount: 3,
    lastMessage: { _id: 'm1', text: '晚上见', createdAt: new Date(2026, 10, 20, 9, 5).getTime(), user: { _id: 'bob' } },
  }
  const view = await render(
    <ProductChatRow chat={chat as never} selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} />
  )
  const label = view.getByRole('button').props.accessibilityLabel as string
  const parts = label.split(', ')
  expect(parts[0]).toBe('Bob')
  expect(parts[1]).toBe('晚上见')
  expect(parts).toHaveLength(4)
  expect(parts[3]).toBe('3 条未读')
})

it('leaves out the unread part when everything is read', async () => {
  const chat = { id: 'bob', title: 'Bob', unreadCount: 0, lastMessage: { _id: 'm1', text: 'ok', createdAt: Date.now(), user: { _id: 'bob' } } }
  const view = await render(
    <ProductChatRow chat={chat as never} selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} />
  )
  const label = view.getByRole('button').props.accessibilityLabel as string
  expect(label.startsWith('Bob, ok, ')).toBe(true)
  expect(label).not.toContain('未读')
})

it('keeps the startup selector separate from the spoken row label', async () => {
  const chat = { id: 'private-conversation', title: 'Bob', unreadCount: 0 }
  const view = await render(
    <ProductChatRow chat={chat as never} testID='xim-startup-first-chat' selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} />
  )
  const row = view.getByTestId('xim-startup-first-chat')
  expect(row.props.accessibilityRole).toBe('button')
  expect(row.props.accessibilityLabel).toBe('Bob')
})

it('draws the line under every row but the last', async () => {
  const chat = { id: 'bob', title: 'Bob', unreadCount: 0 }
  const view = await render(
    <ProductChatRow chat={chat as never} selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} />
  )
  expect(view.getByTestId('chat-row-separator')).toBeTruthy()
  await view.rerender(
    <ProductChatRow chat={chat as never} last selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} />
  )
  expect(view.queryByTestId('chat-row-separator')).toBeNull()
})

it('swiped open, shows 归档 and 删除, and each closes the row as it acts', async () => {
  const chat = { id: 'bob', title: 'Bob', unreadCount: 0 }
  const onArchive = jest.fn()
  const onDelete = jest.fn()
  const view = await render(
    <ProductChatRow chat={chat as never} selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} onArchive={onArchive} onDelete={onDelete} />
  )
  expect(view.queryByLabelText('删除')).toBeNull()
  await fireEvent.press(view.getByTestId('swipe-open'))
  await fireEvent.press(view.getByLabelText('归档'))
  expect(onArchive).toHaveBeenCalledTimes(1)
  expect(view.queryByLabelText('删除')).toBeNull()
  await fireEvent.press(view.getByTestId('swipe-open'))
  await fireEvent.press(view.getByLabelText('删除'))
  expect(onDelete).toHaveBeenCalledTimes(1)
  expect(onArchive).toHaveBeenCalledTimes(1)
})

it('offers 取消归档 in the archive, and no swipe while selecting', async () => {
  const chat = { id: 'bob', title: 'Bob', unreadCount: 0 }
  const view = await render(
    <ProductChatRow chat={chat as never} archived selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} onArchive={noop} onDelete={noop} />
  )
  await fireEvent.press(view.getByTestId('swipe-open'))
  expect(view.getByLabelText('取消归档')).toBeTruthy()
  await view.rerender(
    <ProductChatRow chat={chat as never} archived selected={false} selecting active={false} onPress={noop} onMenu={noop} onArchive={noop} onDelete={noop} />
  )
  expect(view.queryByLabelText('取消归档')).toBeNull()
  expect(view.queryByTestId('swipe-open')).toBeNull()
})

it('a touch elsewhere closes the open row, and the tap that did does not open a chat', async () => {
  const one = { id: 'one', title: 'One', unreadCount: 0 }
  const two = { id: 'two', title: 'Two', unreadCount: 0 }
  const onPress = jest.fn()
  function List () {
    const group = useChatRowSwipeGroup()
    return (
      <ChatRowSwipeContext value={group}>
        <View testID='page' onTouchStart={group.touchStart}>
          <ProductChatRow testID='one' chat={one as never} selected={false} selecting={false} active={false} onPress={noop} onMenu={noop} onArchive={noop} onDelete={noop} />
          <ProductChatRow testID='two' chat={two as never} selected={false} selecting={false} active={false} onPress={onPress} onMenu={noop} onArchive={noop} onDelete={noop} />
        </View>
      </ChatRowSwipeContext>
    )
  }
  const view = await render(<List />)
  await fireEvent.press(view.getAllByTestId('swipe-open')[0])
  // A touch in the open row itself leaves it open: the row tells the page first.
  await fireEvent(view.getByTestId('one'), 'touchStart')
  await fireEvent(view.getByTestId('page'), 'touchStart')
  expect(view.getByLabelText('删除')).toBeTruthy()
  // A tap on another row closes it, and only that.
  await fireEvent(view.getByTestId('two'), 'touchStart')
  await fireEvent(view.getByTestId('page'), 'touchStart')
  await fireEvent.press(view.getByTestId('two'))
  expect(view.queryByLabelText('删除')).toBeNull()
  expect(onPress).not.toHaveBeenCalled()
  // The next tap opens the chat.
  await fireEvent(view.getByTestId('page'), 'touchStart')
  await fireEvent.press(view.getByTestId('two'))
  expect(onPress).toHaveBeenCalledTimes(1)
})

it('takes a drag along the row for a drag, not a tap: in 多选 it does not toggle the row', async () => {
  const chat = { id: 'bob', title: 'Bob', unreadCount: 0 }
  const onPress = jest.fn()
  const view = await render(
    <ProductChatRow testID='row' chat={chat as never} selected={false} selecting active={false} onPress={onPress} onMenu={noop} onArchive={noop} onDelete={noop} />
  )
  const row = view.getByTestId('row')
  await fireEvent(row, 'touchStart', { nativeEvent: { pageX: 300, pageY: 100 } })
  await fireEvent.press(row, { nativeEvent: { pageX: 120, pageY: 102 } })
  expect(onPress).not.toHaveBeenCalled()
  await fireEvent(row, 'touchStart', { nativeEvent: { pageX: 300, pageY: 100 } })
  await fireEvent.press(row, { nativeEvent: { pageX: 304, pageY: 103 } })
  expect(onPress).toHaveBeenCalledTimes(1)
  // A screen reader's tap carries no point.
  await fireEvent.press(row)
  expect(onPress).toHaveBeenCalledTimes(2)
})

it('marks the open chat grey on a phone, as pressed, and blue beside the list on a desktop', async () => {
  const chat = { id: 'bob', title: 'Bob', unreadCount: 0 }
  const palette = productPalette.light
  const background = (view: Awaited<ReturnType<typeof render>>) =>
    StyleSheet.flatten(view.getByTestId('row').props.style).backgroundColor
  const phone = await render(
    <ProductChatRow testID='row' chat={chat as never} selected={false} selecting={false} active onPress={noop} onMenu={noop} />
  )
  expect(background(phone)).toBe(palette.surface2)
  phone.unmount()
  mockDesktop = true
  try {
    const desktop = await render(
      <ProductChatRow testID='row' chat={chat as never} selected={false} selecting={false} active onPress={noop} onMenu={noop} />
    )
    expect(background(desktop)).toBe(palette.accentWeak)
  } finally {
    mockDesktop = false
  }
})
