import { Platform, StatusBar } from 'react-native'
import { expect, it } from '@jest/globals'
import { renderHook } from '@testing-library/react-native'
import { useLightStatusBar } from './useLightStatusBar'

it('does nothing on the web, where the status bar has no stack entries', async () => {
  const os = Platform.OS
  const push = StatusBar.pushStackEntry
  const pop = StatusBar.popStackEntry
  Platform.OS = 'web'
  Object.assign(StatusBar, { pushStackEntry: undefined, popStackEntry: undefined })
  try {
    const { result, unmount } = await renderHook(() => useLightStatusBar())
    expect(result.current).toBe(true)
    await unmount()
  } finally {
    Platform.OS = os
    Object.assign(StatusBar, { pushStackEntry: push, popStackEntry: pop })
  }
})
