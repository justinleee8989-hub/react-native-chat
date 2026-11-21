import React from 'react'
import { Platform } from 'react-native'
import { render, renderHook } from '@testing-library/react-native'

import {
  ComposerInsetsContext,
  useChatKeyboardValue,
  useComposerBottomInset,
} from '../components/chatKeyboard'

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
