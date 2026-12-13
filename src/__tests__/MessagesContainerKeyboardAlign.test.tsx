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

// Why: MessagesContainer/useMessageRows.tsx, `listKey`: history read while the chat opens.
it('starts a chat at its newest message when its history comes while it opens', async () => {
  jest.useFakeTimers()
  const tree = (messages: typeof MESSAGES) => (
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={messages} user={{ _id: 1 }} />
    </ChatKeyboardContext.Provider>
  )
  const view = await render(tree([]))
  await view.rerender(tree(MESSAGES))
  expect(findList(view.toJSON()).props.initialScrollAtEnd).toBe(true)
  await view.unmount()

  // A first message once the chat is open follows the end as any new one.
  const later = await render(tree([]))
  await act(async () => {
    jest.advanceTimersByTime(1600)
  })
  await later.rerender(tree(MESSAGES))
  expect(findList(later.toJSON()).props.initialScrollAtEnd).toBeUndefined()
  await later.unmount()
  jest.useRealTimers()
})

// Why: MessagesContainer/useMessageRows.tsx, `listKey`: a chat that opens on a few received
// messages drew one frame at the top of its history when that came in above them.
it('starts over at the newest message when history comes in above while the chat opens', async () => {
  jest.useFakeTimers()
  // Every list mounted, through a header that counts its mounts.
  let mounts = 0
  const Header = () => {
    React.useEffect(() => {
      mounts++
    }, [])
    return null
  }
  const tree = (messages: typeof MESSAGES, isLocatingMessage = false) => (
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={messages} user={{ _id: 1 }} listProps={{ ListHeaderComponent: Header }} isLocatingMessage={isLocatingMessage} />
    </ChatKeyboardContext.Provider>
  )
  const older = { ...DEFAULT_TEST_MESSAGE, _id: 'test0' }
  const newer = { ...DEFAULT_TEST_MESSAGE, _id: 'test3' }
  const view = await render(tree(MESSAGES))
  expect(mounts).toBe(1)
  // Newest first: a new message at the end keeps the list.
  await view.rerender(tree([newer, ...MESSAGES]))
  expect(mounts).toBe(1)
  // History above it starts the list over, at its newest message.
  await view.rerender(tree([newer, ...MESSAGES, older]))
  expect(mounts).toBe(2)
  expect(findList(view.toJSON()).props.initialScrollAtEnd).toBe(true)
  await view.unmount()

  // A page the user dragged up for, even right away, is theirs: the list stays where they are.
  mounts = 0
  const dragged = await render(tree(MESSAGES))
  await act(async () => {
    findList(dragged.toJSON()).props.onScrollBeginDrag({ nativeEvent: { contentOffset: { x: 0, y: 0 } } })
  })
  await dragged.rerender(tree([...MESSAGES, older]))
  expect(mounts).toBe(1)
  await dragged.unmount()

  // So is the message the app took the list to (a search result): history coming in above it,
  // during the scroll or after, does not take the list back to the newest one.
  mounts = 0
  const located = await render(tree(MESSAGES))
  await located.rerender(tree(MESSAGES, true))
  await located.rerender(tree([...MESSAGES, older], true))
  await located.rerender(tree([...MESSAGES, older, { ...DEFAULT_TEST_MESSAGE, _id: 'test-1' }]))
  expect(mounts).toBe(1)
  await located.unmount()

  // A list started over settles again before its rows slide: its first layout is from estimated
  // heights, as the first list's was.
  mounts = 0
  const restarted = await render(tree(MESSAGES))
  await layOut(findList(restarted.toJSON()), 600)
  await act(async () => {
    jest.advanceTimersByTime(600)
  })
  expect(findList(restarted.toJSON()).props.itemLayoutAnimation).toBeDefined()
  await restarted.rerender(tree([...MESSAGES, older]))
  expect(mounts).toBe(2)
  expect(findList(restarted.toJSON()).props.itemLayoutAnimation).toBeUndefined()
  await act(async () => {
    jest.advanceTimersByTime(600)
  })
  expect(findList(restarted.toJSON()).props.itemLayoutAnimation).toBeDefined()
  await restarted.unmount()

  // Once the chat is open, history above is the list's own to keep in place.
  mounts = 0
  const later = await render(tree(MESSAGES))
  await act(async () => {
    jest.advanceTimersByTime(1600)
  })
  await later.rerender(tree([...MESSAGES, older]))
  expect(mounts).toBe(1)
  await later.unmount()
  jest.useRealTimers()
})

// Why: MessagesContainer/index.tsx, `followEnd`: only a message coming in at the end animates.
it('follows the end without a scroll unless a message comes in at the end', async () => {
  jest.useFakeTimers()
  const tree = (messages: typeof MESSAGES) => (
    <ChatKeyboardContext.Provider value={keyboard}>
      <MessagesContainer messages={messages} user={{ _id: 1 }} />
    </ChatKeyboardContext.Provider>
  )
  const older = { ...DEFAULT_TEST_MESSAGE, _id: 'test0' }
  const newer = { ...DEFAULT_TEST_MESSAGE, _id: 'test3' }
  const view = await render(tree(MESSAGES))
  const still = findList(view.toJSON()).props.maintainScrollAtEnd
  expect(still).toEqual({ animated: false })
  // Newest first: older history goes last, and changes nothing.
  await view.rerender(tree([...MESSAGES, older]))
  expect(findList(view.toJSON()).props.maintainScrollAtEnd).toBe(still)
  // A message at the end gets the list's own follow for a while.
  await view.rerender(tree([newer, ...MESSAGES, older]))
  expect(findList(view.toJSON()).props.maintainScrollAtEnd).not.toBe(still)
  await act(async () => {
    jest.advanceTimersByTime(1100)
  })
  expect(findList(view.toJSON()).props.maintainScrollAtEnd).toBe(still)
  await view.unmount()
  jest.useRealTimers()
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

// A message being gone to: the app loads its history page by page, each page put in above. Kept to
// its end meanwhile, the list went to its end with each page before it went to the message.
it('does not keep to the end while a message is being located', async () => {
  const view = await render(<MessagesContainer messages={MESSAGES} user={{ _id: 1 }} />)
  expect(findList(view.toJSON()).props.maintainScrollAtEnd).toBeDefined()

  await view.rerender(<MessagesContainer messages={MESSAGES} user={{ _id: 1 }} isLocatingMessage />)
  expect(findList(view.toJSON()).props.maintainScrollAtEnd).toBeUndefined()

  await view.rerender(<MessagesContainer messages={MESSAGES} user={{ _id: 1 }} />)
  expect(findList(view.toJSON()).props.maintainScrollAtEnd).toBeDefined()
})
