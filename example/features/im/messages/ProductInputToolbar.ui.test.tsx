import React from 'react'
import { BackHandler, Platform, Pressable as MockPressable, Text as MockText, View as MockView } from 'react-native'
import { afterEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { ProductInputToolbar } from './ProductInputToolbar'

jest.mock('../application/store', () => ({ reportError: jest.fn() }))
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void | (() => void)) => require('react').useEffect(effect, [effect]) }))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({}) }))
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))
const mockKeyboardListeners: Record<string, Array<() => void>> = {}
const mockValue = (initial: number) => {
  const value = { value: initial, get: () => value.value, set: (next: number) => {
    value.value = next 
  } }
  return value
}
// The chat's keyboard handling, as on a phone; null as on the web.
type MockChatKeyboard = {
  lift: ReturnType<typeof mockValue>
  panelSpace: ReturnType<typeof mockValue>
  panelHeight: ReturnType<typeof mockValue>
  freeze: { get: () => boolean }
  replaceKeyboard: jest.Mock<(dismiss: () => void) => boolean>
  replacePanel: jest.Mock<(focus?: () => void) => boolean>
}
let mockChatKeyboard: MockChatKeyboard | null = null
// The chat's keyboard handling with the keyboard down: a panel slides in from nothing.
const mockPhoneKeyboard = (): MockChatKeyboard => ({
  lift: mockValue(0),
  panelSpace: mockValue(0),
  panelHeight: mockValue(0),
  freeze: { get: () => false },
  replaceKeyboard: jest.fn(() => false),
  replacePanel: jest.fn(() => false),
})
afterEach(() => {
  mockChatKeyboard = null
  jest.useRealTimers()
  jest.restoreAllMocks()
})
jest.mock('react-native-keyboard-controller', () => ({
  useReanimatedKeyboardAnimation: () => ({ height: { value: 0 } }),
  KeyboardEvents: {
    addListener: (name: string, listener: () => void) => {
      (mockKeyboardListeners[name] ??= []).push(listener)
      return { remove: () => {
        mockKeyboardListeners[name] = mockKeyboardListeners[name].filter(item => item !== listener) 
      } }
    },
  },
}))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }))
jest.mock('react-native-reanimated', () => {
  const Native = require('react-native')
  const useSharedValue = (initial: unknown) => {
    const value = { value: initial, get: () => value.value, set: (next: unknown) => {
      value.value = next 
    } }
    return value
  }
  return { __esModule: true, default: { View: Native.View }, Easing: { bezier: () => () => 0 }, withTiming: (to: unknown) => to, withDelay: (_ms: number, to: unknown) => to, useAnimatedStyle: (style: () => object) => style(), useSharedValue }
})
jest.mock('@kesha-antonov/react-native-chat', () => ({ InputToolbar: ({ renderActions, onPressEmoji }: { renderActions: () => React.ReactNode, onPressEmoji: () => void }) => <MockView>{renderActions()}<MockPressable onPress={onPressEmoji}><MockText>表情</MockText></MockPressable></MockView>, buildAttachmentMessages: jest.fn(), useCloseOnChatTap: jest.fn(), useComposerBottomInset: jest.fn(), useChatKeyboard: () => mockChatKeyboard }))
it('opens inline attachments and delegates picks to the real send callback, then inserts emoji into the draft', async () => {
  const onPick = jest.fn<(...args: unknown[]) => Promise<null>>(async () => null)
  const onChangeText = jest.fn()
  const picks = [{ type: 'file' as const, uri: 'file:///document', name: 'document' }]
  const view = await render(<ProductInputToolbar text='draft' textInputProps={{ onChangeText }} attachments={{ onPick, tabs: ['file'], renderAttachmentMenu: props => props.visible && <MockPressable onPress={() => props.onSend(picks, 'caption')}><MockText>文件</MockText></MockPressable> }} />)
  expect(view.queryByText('文件')).toBeNull()
  await fireEvent.press(view.getByLabelText('更多附件'))
  await fireEvent.press(view.getByText('文件'))
  expect(onPick).toHaveBeenCalledWith(picks, { caption: 'caption' })
  await fireEvent.press(view.getByText('表情'))
  expect(view.queryByText('文件')).toBeNull()
  await fireEvent.press(view.getByLabelText('😀'))
  expect(onChangeText).toHaveBeenCalledWith('draft😀')
})

// The keyboard takes the emoji panel's place: the panel stays under it until the keyboard is up,
// rather than going first and dropping the composer to the bottom before the keyboard rises.
it('keeps the emoji panel until the keyboard that replaces it is up', async () => {
  jest.useFakeTimers()
  mockChatKeyboard = mockPhoneKeyboard()
  const focus = jest.fn()
  const view = await render(<ProductInputToolbar text='' textInputProps={{ ref: { current: { focus } } } as never} />)
  await fireEvent.press(view.getByText('表情'))
  expect(view.getByLabelText('😀')).toBeTruthy()
  await fireEvent.press(view.getByText('表情'))
  expect(focus).toHaveBeenCalled()
  expect(view.getByLabelText('😀')).toBeTruthy()
  await act(async () => {
    mockKeyboardListeners.keyboardDidShow?.forEach(listener => listener())
    jest.advanceTimersByTime(300)
  })
  expect(view.queryByLabelText('😀')).toBeNull()
  expect(mockChatKeyboard.panelSpace.get()).toBe(0)
  mockChatKeyboard = null
  jest.useRealTimers()
})

it('lets the emoji panel go by itself when focusing brings up no keyboard', async () => {
  jest.useFakeTimers()
  mockChatKeyboard = mockPhoneKeyboard()
  const view = await render(<ProductInputToolbar text='' textInputProps={{ ref: { current: { focus: jest.fn() } } } as never} />)
  await fireEvent.press(view.getByText('表情'))
  await fireEvent.press(view.getByText('表情'))
  expect(view.getByLabelText('😀')).toBeTruthy()
  await act(async () => {
    jest.advanceTimersByTime(1100)
  })
  expect(view.queryByLabelText('😀')).toBeNull()
  mockChatKeyboard = null
  jest.useRealTimers()
})

// The panel says how far it reaches once it is measured, and gives it back when it closes.
it('lifts the composer by the panel and lets it down when the panel closes', async () => {
  jest.useFakeTimers()
  mockChatKeyboard = mockPhoneKeyboard()
  const view = await render(<ProductInputToolbar text='' />)
  await fireEvent.press(view.getByText('表情'))
  const grid = view.getByLabelText('😀')
  // The emoji panel measures itself too; the slot around it is the next one up.
  type Node = { props: { onLayout?: unknown }, parent: Node | null }
  const measuring: Node[] = []
  for (let node = grid.parent as Node | null; node; node = node.parent)
    if (node.props.onLayout && !measuring.some(seen => seen.props.onLayout === node!.props.onLayout))
      measuring.push(node)
  const measured = measuring[1]
  await act(async () => {
    (measured?.props.onLayout as (event: object) => void)({ nativeEvent: { layout: { height: 216 } } })
  })
  expect(mockChatKeyboard.panelSpace.get()).toBe(216)
  await fireEvent.press(view.getByLabelText('更多附件'))
  await fireEvent.press(view.getByLabelText('更多附件'))
  await act(async () => {
    jest.advanceTimersByTime(300)
  })
  expect(mockChatKeyboard.panelSpace.get()).toBe(0)
  expect(view.queryByLabelText('😀')).toBeNull()
  mockChatKeyboard = null
  jest.useRealTimers()
})

// Over the keyboard the chat holds still while the keyboard goes, and moves the composer to the
// panel's height itself: the panel only says that height and leaves the keyboard to the chat.
it('hands the keyboard over to the chat when a panel takes its place', async () => {
  mockChatKeyboard = mockPhoneKeyboard()
  mockChatKeyboard.replaceKeyboard.mockImplementation(() => true)
  const view = await render(<ProductInputToolbar text='' />)
  await fireEvent.press(view.getByText('表情'))
  expect(mockChatKeyboard.replaceKeyboard).toHaveBeenCalledTimes(1)
  expect(view.getByLabelText('😀')).toBeTruthy()
  const grid = view.getByLabelText('😀')
  type Node = { props: { onLayout?: unknown }, parent: Node | null }
  const measuring: Node[] = []
  for (let node = grid.parent as Node | null; node; node = node.parent)
    if (node.props.onLayout && !measuring.some(seen => seen.props.onLayout === node!.props.onLayout))
      measuring.push(node)
  await act(async () => {
    (measuring[1]?.props.onLayout as (event: object) => void)({ nativeEvent: { layout: { height: 216 } } })
  })
  expect(mockChatKeyboard.panelHeight.get()).toBe(216)
  expect(mockChatKeyboard.panelSpace.get()).toBe(0)
})

// With the panel up, the chat brings the keyboard in its place: the composer is focused by the chat,
// once its list is ready for the keyboard, not at the press.
it('lets the chat bring the keyboard in the panel\'s place', async () => {
  mockChatKeyboard = mockPhoneKeyboard()
  mockChatKeyboard.replacePanel.mockImplementation(() => true)
  const focus = jest.fn()
  const view = await render(<ProductInputToolbar text='' textInputProps={{ ref: { current: { focus } } } as never} />)
  await fireEvent.press(view.getByText('表情'))
  await fireEvent.press(view.getByText('表情'))
  expect(mockChatKeyboard.replacePanel).toHaveBeenCalledTimes(1)
  expect(focus).not.toHaveBeenCalled()
  mockChatKeyboard.replacePanel.mock.calls[0]![0]!()
  expect(focus).toHaveBeenCalledTimes(1)
})

// Android's back key closes the panel, and is the chat's again once the panel is closed.
it('closes an open panel on Android\'s back key instead of leaving the chat', async () => {
  jest.replaceProperty(Platform, 'OS', 'android')
  const listeners: (() => boolean)[] = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, listener) => {
    listeners.push(listener as () => boolean)
    return { remove: () => listeners.splice(listeners.indexOf(listener as () => boolean), 1) }
  })
  const view = await render(<ProductInputToolbar text='' />)
  expect(listeners).toHaveLength(0)
  await fireEvent.press(view.getByText('表情'))
  expect(view.getByLabelText('😀')).toBeTruthy()
  expect(listeners).toHaveLength(1)
  let handled: boolean | undefined
  await act(async () => {
    handled = listeners[0]!()
  })
  expect(handled).toBe(true)
  expect(view.queryByLabelText('😀')).toBeNull()
  expect(listeners).toHaveLength(0)
})

// The web has no keyboard to trade with: the panel goes at once, as before.
it('closes the emoji panel at once without the chat keyboard handling', async () => {
  const view = await render(<ProductInputToolbar text='' textInputProps={{ ref: { current: { focus: jest.fn() } } } as never} />)
  await fireEvent.press(view.getByText('表情'))
  expect(view.getByLabelText('😀')).toBeTruthy()
  await fireEvent.press(view.getByText('表情'))
  expect(view.queryByLabelText('😀')).toBeNull()
})

it('keeps the composer mounted while permissions are pending', async () => {
  const view = await render(<ProductInputToolbar accessPending text='' />)
  const initial = view.getByTestId('product-composer')
  expect(initial.props.pointerEvents).toBe('none')
  expect(view.getByLabelText('更多附件')).toBeTruthy()
  expect(view.getByLabelText('加载中…').props.accessibilityState).toEqual({ busy: true })
  await view.rerender(<ProductInputToolbar accessPending={false} text='' />)
  expect(view.getByTestId('product-composer').props.pointerEvents).toBe('auto')
  // Not on the composer itself: Android would keep reading it as busy once the wait is over.
  expect(view.getByTestId('product-composer').props.accessibilityState).toBeUndefined()
  expect(view.queryByLabelText('加载中…')).toBeNull()
})
