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

// The keyboard pads the list from inside; the space holding a short conversation at the bottom
// must not depend on it, or the conversation drops by it once the keyboard has closed.
it('holds a short conversation at the bottom by the list height, with the keyboard handled', async () => {
  const { toJSON } = await render(
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={MESSAGES} user={{ _id: 1 }} />
    </ChatKeyboardContext.Provider>
  )

  expect(minHeightOf(findList(toJSON()))).toBeUndefined()
  await layOut(findList(toJSON()), 700)
  expect(minHeightOf(findList(toJSON()))).toBe(700)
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
