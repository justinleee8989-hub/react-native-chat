import { BackHandler, Platform } from 'react-native'
import { afterEach, expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { useAndroidBack } from './useAndroidBack'

jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void | (() => void)) => require('react').useEffect(effect, [effect]) }))

afterEach(() => {
  jest.restoreAllMocks()
})

/** BackHandler's listeners, registered and removed as the hook does. */
function backListeners () {
  const listeners: (() => boolean)[] = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, listener) => {
    listeners.push(listener as () => boolean)
    return { remove: () => listeners.splice(listeners.indexOf(listener as () => boolean), 1) }
  })
  return listeners
}

it('takes Android\'s back key while enabled, with the latest handler, and gives it back after', async () => {
  jest.replaceProperty(Platform, 'OS', 'android')
  const listeners = backListeners()
  const first = jest.fn()
  const latest = jest.fn()
  const { rerender, unmount } = await renderHook(
    ({ enabled, onBack }: { enabled: boolean, onBack: () => void }) => useAndroidBack(enabled, onBack),
    { initialProps: { enabled: false, onBack: first } }
  )
  expect(listeners).toHaveLength(0)
  await rerender({ enabled: true, onBack: first })
  await rerender({ enabled: true, onBack: latest })
  expect(listeners).toHaveLength(1)
  let handled: boolean | undefined
  await act(async () => {
    handled = listeners[0]!()
  })
  expect(handled).toBe(true)
  expect(latest).toHaveBeenCalledTimes(1)
  expect(first).not.toHaveBeenCalled()
  await rerender({ enabled: false, onBack: latest })
  expect(listeners).toHaveLength(0)
  await rerender({ enabled: true, onBack: latest })
  await unmount()
  expect(listeners).toHaveLength(0)
})

it('leaves the key alone off Android', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios')
  const listeners = backListeners()
  await renderHook(() => useAndroidBack(true, jest.fn()))
  expect(listeners).toHaveLength(0)
})
