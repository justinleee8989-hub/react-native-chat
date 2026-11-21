import React from 'react'
import { render } from '@testing-library/react-native'

import {
  ComposerPanelsContext,
  createComposerPanelsStore,
  useCloseOnChatTap,
} from '../components/composerPanels'

function Panel ({ close }: { close?: () => void }) {
  useCloseOnChatTap(close)
  return null
}

// The built-in emoji keyboard and an app's own panel both close on a tap on the chat.
it('closes every panel that asked to be closed', async () => {
  const store = createComposerPanelsStore()
  const closeEmoji = jest.fn()
  const closeAppPanel = jest.fn()
  await render(
    <ComposerPanelsContext.Provider value={store}>
      <Panel close={closeEmoji} />
      <Panel close={closeAppPanel} />
      <Panel />
    </ComposerPanelsContext.Provider>
  )

  store.close()

  expect(closeEmoji).toHaveBeenCalledTimes(1)
  expect(closeAppPanel).toHaveBeenCalledTimes(1)
})

it('stops closing a panel once it has nothing to close', async () => {
  const store = createComposerPanelsStore()
  const close = jest.fn()
  const tree = (isOpen: boolean) => (
    <ComposerPanelsContext.Provider value={store}>
      <Panel close={isOpen ? close : undefined} />
    </ComposerPanelsContext.Provider>
  )
  const { rerender } = await render(tree(true))
  await rerender(tree(false))

  store.close()

  expect(close).not.toHaveBeenCalled()
})
