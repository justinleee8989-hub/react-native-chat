import React from 'react'
import { StyleSheet } from 'react-native'
import { act } from '@testing-library/react-native'
import { makeMutable } from 'react-native-reanimated'

import { MessagesContainer } from '..'
import { ChatKeyboard, ChatKeyboardContext } from '../components/chatKeyboard'
import { DEFAULT_TEST_MESSAGE } from './data'
import { render } from './renderWithGestureRoot'

const MESSAGES = [
  { ...DEFAULT_TEST_MESSAGE, _id: 'test1' },
  { ...DEFAULT_TEST_MESSAGE, _id: 'test2' },
]

const keyboard: ChatKeyboard = { lift: makeMutable(0), offset: 0, endAdjustment: makeMutable(0) }

// The list, found in the rendered tree by the prop only it has.
const findList = (node: any): any => {
  if (node == null || typeof node !== 'object')
    return undefined
  if (node.props?.alignItemsAtEnd !== undefined)
    return node
  const children = (Array.isArray(node) ? node : node.children ?? []) as any[]
  return children.reduce<any>((found, child) => found ?? findList(child), undefined)
}

const layOut = (list: any, height: number) =>
  act(() => {
    list.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } })
  })

const minHeightOf = (list: any) => StyleSheet.flatten(list.props.contentContainerStyle)?.minHeight
const flexGrowOf = (list: any) => StyleSheet.flatten(list.props.contentContainerStyle)?.flexGrow

// The keyboard pads the list from inside; the space holding a short conversation at the bottom
// must not depend on it, or the conversation drops by it once the keyboard has closed. The content
// also grows to the list in the list's own layout: the measured minimum came a render late, and
// Android clamped the scroll to the shorter content meanwhile.
it('holds a short conversation at the bottom by the list height, with the keyboard handled', async () => {
  const { toJSON } = await render(
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={MESSAGES} user={{ _id: 1 }} />
    </ChatKeyboardContext.Provider>
  )

  expect(minHeightOf(findList(toJSON()))).toBeUndefined()
  await layOut(findList(toJSON()), 700)
  expect(minHeightOf(findList(toJSON()))).toBe(700)
  expect(flexGrowOf(findList(toJSON()))).toBe(1)
})

it('leaves the content height alone without keyboard handling', async () => {
  const { toJSON } = await render(<MessagesContainer messages={MESSAGES} user={{ _id: 1 }} />)

  await layOut(findList(toJSON()), 700)
  expect(minHeightOf(findList(toJSON()))).toBeUndefined()
})

it('leaves the content height alone for a conversation pinned to the top', async () => {
  const { toJSON } = await render(
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={MESSAGES} user={{ _id: 1 }} isAlignedTop />
    </ChatKeyboardContext.Provider>
  )

  await layOut(findList(toJSON()), 700)
  expect(minHeightOf(findList(toJSON()))).toBeUndefined()
})

// Why: MessagesContainer/index.tsx, where the lift is chosen.
it('does not lift an empty chat with the keyboard, and lifts it once it has messages', async () => {
  const view = await render(
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={[]} user={{ _id: 1 }} />
    </ChatKeyboardContext.Provider>
  )
  expect(findList(view.toJSON()).props.keyboardLiftBehavior).toBe('never')

  await view.rerender(
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={MESSAGES} user={{ _id: 1 }} />
    </ChatKeyboardContext.Provider>
  )
  expect(findList(view.toJSON()).props.keyboardLiftBehavior).toBe('always')
})

// Why: MessagesContainer/useMessageRows.tsx, where the initial scroll is chosen.
it('gives an empty chat no initial scroll, and one with messages the scroll to the end', async () => {
  const empty = await render(
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={[]} user={{ _id: 1 }} />
    </ChatKeyboardContext.Provider>
  )
  expect(findList(empty.toJSON()).props.initialScrollAtEnd).toBeUndefined()
  expect(findList(empty.toJSON()).props.initialScrollIndex).toBeUndefined()
  await empty.unmount()

  const chat = await render(
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={MESSAGES} user={{ _id: 1 }} />
    </ChatKeyboardContext.Provider>
  )
  expect(findList(chat.toJSON()).props.initialScrollAtEnd).toBe(true)
})

// Why: MessagesContainer/index.tsx, where an empty list says it is ready.
it('says an empty list is ready once it is laid out, and only once', async () => {
  const onReady = jest.fn()
  const view = await render(<MessagesContainer messages={[]} user={{ _id: 1 }} listProps={{ onReady }} />)
  expect(onReady).not.toHaveBeenCalled()
  await layOut(findList(view.toJSON()), 700)
  await layOut(findList(view.toJSON()), 600)
  expect(onReady).toHaveBeenCalledTimes(1)
})
