import React from 'react'
import { Platform } from 'react-native'
import { act, render, renderHook } from '@testing-library/react-native'

import {
  ComposerInsetsContext,
  useChatKeyboardValue,
  useComposerBottomInset,
} from '../components/chatKeyboard'

// A derived value that follows its inputs, as on a device (the stock mock computes it once).
jest.mock('react-native-reanimated', () => {
  const {
    createJSReanimatedModule,
  } = require('react-native-reanimated/src/ReanimatedModule/js-reanimated/JSReanimated')
  Object.getPrototypeOf(createJSReanimatedModule()).setCSSEventHandler = () => {}
  const mock = require('react-native-reanimated/mock')
  return {
    ...mock,
    __esModule: true,
    useDerivedValue: (processor: () => unknown) => ({
      get value () {
        return processor() 
      },
      get: processor,
    }),
  }
})

// The keyboard's events, given by hand: the handlers the chat registered.
type KeyboardHandlers = Partial<Record<'onStart' | 'onMove' | 'onEnd', (event: { height: number, progress: number }) => void>>
let mockKeyboardHandlers: KeyboardHandlers = {}
jest.mock('react-native-keyboard-controller', () => ({
  ...jest.requireActual<object>('react-native-keyboard-controller/jest'),
  // The first render's: the mocked shared values are new at every render, and the hook's are the
  // first render's.
  useKeyboardHandler: (handlers: KeyboardHandlers) => {
    if (!mockKeyboardHandlers.onEnd)
      mockKeyboardHandlers = handlers
  },
}))
beforeEach(() => {
  mockKeyboardHandlers = {}
})

function Composer ({ inset }: { inset: number }) {
  useComposerBottomInset(inset)
  return null
}

// The keyboard covers the space the composer keeps for the home indicator, so the list's end is
// padded by the keyboard less it; with an app's toolbar around the built-in one, the larger holds.
it('takes the largest space a composer keeps below itself', async () => {
  const { result } = await renderHook(() => useChatKeyboardValue(0, true))
  const { keyboard, composerInsets } = result.current
  const endAdjustment = () => keyboard?.endAdjustment.get()
  const tree = (insets: number[]) => (
    <ComposerInsetsContext.Provider value={composerInsets}>
      {insets.map((inset, index) => <Composer key={index} inset={inset} />)}
    </ComposerInsetsContext.Provider>
  )

  expect(endAdjustment()).toBe(0)
  const { rerender, unmount } = await render(tree([0, 34]))
  expect(endAdjustment()).toBe(-34)
  await rerender(tree([0]))
  expect(endAdjustment()).toBe(0)
  await unmount()
  expect(endAdjustment()).toBe(0)
})

// A composer panel (emoji, attachments) stands in for the keyboard: the composer is lifted by the
// higher of the two, and the list's end is padded by what the panel reaches past the keyboard.
it('lifts the composer by a panel as by the keyboard', async () => {
  const { result } = await renderHook(() => useChatKeyboardValue(0, true))
  const keyboard = result.current.keyboard!

  expect(keyboard.lift.get()).toBe(0)
  keyboard.panelSpace.set(260)
  expect(keyboard.lift.get()).toBe(260)
  expect(keyboard.endAdjustment.get()).toBe(260)
  keyboard.panelSpace.set(0)
  expect(keyboard.lift.get()).toBe(0)
  expect(keyboard.endAdjustment.get()).toBe(0)
})

// With the keyboard down there is nothing to hand over: the panel slides in by itself.
it('leaves a panel to itself when the keyboard is not up', async () => {
  const { result } = await renderHook(() => useChatKeyboardValue(0, true))
  const keyboard = result.current.keyboard!
  const dismiss = jest.fn()

  expect(keyboard.replaceKeyboard(dismiss)).toBe(false)
  expect(dismiss).not.toHaveBeenCalled()
  expect(keyboard.freeze.get()).toBe(false)
})

// Over the keyboard, the list holds still while the keyboard goes, and lets go once it is gone.
it('holds the list while a panel takes the keyboard\'s place', async () => {
  jest.useFakeTimers()
  const { result } = await renderHook(() => useChatKeyboardValue(0, true))
  const keyboard = result.current.keyboard!
  const dismiss = jest.fn()
  mockKeyboardHandlers.onMove?.({ height: 336, progress: 1 })

  await act(async () => {
    expect(keyboard.replaceKeyboard(dismiss)).toBe(true)
  })
  // Once the list has seen the freeze.
  expect(dismiss).not.toHaveBeenCalled()
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(dismiss).toHaveBeenCalledTimes(1)
  expect(keyboard.freeze.get()).toBe(true)
  expect(keyboard.lift.get()).toBe(336)
  mockKeyboardHandlers.onMove?.({ height: 0, progress: 0 })
  expect(keyboard.freeze.get()).toBe(true)
  expect(keyboard.lift.get()).toBe(336)
  await act(async () => {
    mockKeyboardHandlers.onEnd?.({ height: 0, progress: 0 })
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(keyboard.freeze.get()).toBe(false)
  expect(keyboard.lift.get()).toBe(336)
  jest.useRealTimers()
})

// Keyboard, panel, keyboard, panel within the hold's limit: the first hold's fallback does not let
// go of the second hold while its keyboard is still going.
it('keeps a newer hold when an older one\'s time runs out', async () => {
  jest.useFakeTimers()
  const { result } = await renderHook(() => useChatKeyboardValue(0, true))
  const keyboard = result.current.keyboard!
  mockKeyboardHandlers.onMove?.({ height: 336, progress: 1 })
  // Keyboard to panel, and the keyboard's end heard.
  await act(async () => {
    expect(keyboard.replaceKeyboard(() => {})).toBe(true)
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  await act(async () => {
    mockKeyboardHandlers.onEnd?.({ height: 0, progress: 0 })
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(keyboard.freeze.get()).toBe(false)
  // Panel to keyboard.
  await act(async () => {
    expect(keyboard.replacePanel(() => {})).toBe(true)
  })
  mockKeyboardHandlers.onStart?.({ height: 336, progress: 1 })
  mockKeyboardHandlers.onMove?.({ height: 336, progress: 1 })
  await act(async () => {
    mockKeyboardHandlers.onEnd?.({ height: 336, progress: 1 })
  })
  // Keyboard to panel again; its keyboard still going when the first hold's time is up.
  await act(async () => {
    expect(keyboard.replaceKeyboard(() => {})).toBe(true)
  })
  await act(async () => {
    jest.advanceTimersByTime(700)
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(keyboard.freeze.get()).toBe(true)
  // Its own end lets it go.
  await act(async () => {
    mockKeyboardHandlers.onEnd?.({ height: 0, progress: 0 })
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(keyboard.freeze.get()).toBe(false)
  jest.useRealTimers()
})

// No panel up: the keyboard comes by itself, nothing for the chat to do.
it('leaves the keyboard to itself when no panel is up', async () => {
  const { result } = await renderHook(() => useChatKeyboardValue(0, true))
  const keyboard = result.current.keyboard!
  const focus = jest.fn()

  expect(keyboard.replacePanel(focus)).toBe(false)
  expect(focus).not.toHaveBeenCalled()
  expect(keyboard.freeze.get()).toBe(false)
})

// With a panel up, the keyboard comes in its place: the composer rises with it from the panel's
// height, the list is padded for the keyboard alone, and at its end the panel holds nothing up.
it('brings the keyboard in the place of a panel', async () => {
  jest.useFakeTimers()
  const { result } = await renderHook(() => useChatKeyboardValue(0, true))
  const keyboard = result.current.keyboard!
  const focus = jest.fn()
  keyboard.panelSpace.set(260)

  await act(async () => {
    expect(keyboard.replacePanel(focus)).toBe(true)
  })
  // Asked for once the list is rendered not keeping to its end.
  expect(focus).toHaveBeenCalledTimes(1)
  expect(keyboard.freeze.get()).toBe(false)
  expect(keyboard.endAdjustment.get()).toBe(0)
  expect(keyboard.lift.get()).toBe(260)
  mockKeyboardHandlers.onStart?.({ height: 336, progress: 1 })
  mockKeyboardHandlers.onMove?.({ height: 168, progress: 0.5 })
  expect(keyboard.lift.get()).toBe(298)
  mockKeyboardHandlers.onMove?.({ height: 336, progress: 1 })
  await act(async () => {
    mockKeyboardHandlers.onEnd?.({ height: 336, progress: 1 })
  })
  expect(keyboard.lift.get()).toBe(336)
  expect(keyboard.panelSpace.get()).toBe(0)
  expect(keyboard.freeze.get()).toBe(false)
  jest.useRealTimers()
})

it('is off when turned off', async () => {
  const { result } = await renderHook(() => useChatKeyboardValue(0, false))

  expect(result.current.keyboard).toBeNull()
})

it('is off on the web, which has no keyboard to keep clear of', async () => {
  const os = Platform.OS
  Platform.OS = 'web'
  const { result } = await renderHook(() => useChatKeyboardValue(0, true))
  Platform.OS = os

  expect(result.current.keyboard).toBeNull()
})
