import { renderHook } from '@testing-library/react-native'

import { useChatContextValue } from '../Chat/useChatContextValue'

// An app hands `labels` as a new object on each render. The resolved labels keep their identity
// while the text is the same: the rows' long-press menu is built from them, and a new set
// re-rendered every mounted row each time the app's screen rendered (a page of history loading).
it('keeps the resolved labels while their text is the same', async () => {
  const { result, rerender } = await renderHook(
    ({ send }: { send: string }) => useChatContextValue({ labels: { send } }),
    { initialProps: { send: 'Send it' } }
  )
  const first = result.current.resolvedLabels
  expect(first.send).toBe('Send it')

  await rerender({ send: 'Send it' })
  expect(result.current.resolvedLabels).toBe(first)

  await rerender({ send: 'Go' })
  expect(result.current.resolvedLabels).not.toBe(first)
  expect(result.current.resolvedLabels.send).toBe('Go')
})
