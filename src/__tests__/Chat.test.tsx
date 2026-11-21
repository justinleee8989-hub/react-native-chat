import React from 'react'
import { Dimensions, View } from 'react-native'
import { act, render, fireEvent } from '@testing-library/react-native'
import { KeyboardContext } from 'react-native-keyboard-controller'

import { Chat } from '..'
import { waitForRows } from './waitForRows'

// Stands in for what a mounted `KeyboardProvider` puts in the context: one Reanimated
// shared value per field.
const mountedKeyboardProvider = {
  reanimated: {
    progress: { value: 0, _isReanimatedSharedValue: true },
    height: { value: 0, _isReanimatedSharedValue: true },
  },
} as any

const messages = [
  {
    _id: 1,
    text: 'Hello developer',
    createdAt: new Date(Date.UTC(2024, 0, 1, 12, 0)),
    user: {
      _id: 2,
      name: 'John Doe',
    },
  },
]

const normalizeGestureHandlerTags = (value: any): any => {
  if (Array.isArray(value))
    return value.map(normalizeGestureHandlerTags)

  if (value == null || typeof value !== 'object')
    return value

  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null)
    return value

  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      if (key === 'handlerTags') {
        const tags = Array.isArray(child) ? child.map(() => '[handler-tag]') : '[handler-tag]'
        return [key, tags]
      }

      if (key === 'handlerTag')
        return [key, '[handler-tag]']

      return [key, normalizeGestureHandlerTags(child)]
    })
  )
}

it('should render <Chat/> and compare with snapshot', async () => {
  const requestAnimationFrame = jest
    .spyOn(global, 'requestAnimationFrame')
    .mockImplementation(() => 0)

  try {
    const { toJSON } = await render(
      <Chat
        messages={messages}
        onSend={() => {}}
        user={{
          _id: 1,
        }}
      />
    )

    expect(normalizeGestureHandlerTags(toJSON())).toMatchSnapshot()
  } finally {
    requestAnimationFrame.mockRestore()
  }
})

it('preserves the default `text` prop on initial render (#603)', async () => {
  const { getByDisplayValue, getByTestId } = await render(
    <Chat
      messages={messages}
      onSend={() => {}}
      user={{
        _id: 1,
      }}
      text='test'
    />
  )

  // Mount the input toolbar by simulating the initial layout pass (this is also
  // where the text-init/reset logic runs that #603 reported as clearing text).
  await fireEvent(getByTestId('GC_WRAPPER'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
  })

  // The composer must show the provided default text, not a cleared value.
  expect(getByDisplayValue('test')).toBeTruthy()
})

it('keeps the toolbar hidden until the keyboard offset is actually measured (#12)', async () => {
  // Leaves the native measurement pending instead of resolving it, so we can
  // inspect the state in between the layout event and the measurement landing.
  let resolveMeasurement: ((x: number, y: number) => void) | undefined

  const measureInWindow = jest
    .spyOn(View.prototype as unknown as { measureInWindow: unknown }, 'measureInWindow' as never)
    .mockImplementation(((callback: (x: number, y: number) => void) => {
      resolveMeasurement = callback
    }) as never)

  try {
    const { getByTestId } = await render(
      <Chat messages={messages} onSend={() => {}} user={{ _id: 1 }} />
    )

    await fireEvent(getByTestId('GC_WRAPPER'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
    })

    // The layout event fired, but the native measurement it kicked off has not
    // resolved yet - the toolbar must stay hidden rather than paint at the
    // pre-measurement seed (offset 0), which is wrong for any chat that is not
    // full-screen.
    expect(getByTestId('GC_CONTENT').props.style).toContainEqual({ opacity: 0 })

    await act(() => {
      resolveMeasurement?.(0, 96)
    })

    // Once the real offset has landed, the toolbar is revealed.
    expect(getByTestId('GC_CONTENT').props.style).not.toContainEqual({ opacity: 0 })
  } finally {
    measureInWindow.mockRestore()
  }
})

it('should render <Chat/> with light colorScheme and compare with snapshot', async () => {
  const { toJSON } = await render(
    <Chat
      messages={messages}
      onSend={() => {}}
      user={{
        _id: 1,
      }}
      colorScheme='light'
    />
  )
  await waitForRows()

  expect(normalizeGestureHandlerTags(toJSON())).toMatchSnapshot()
})

it('should render <Chat/> with dark colorScheme and compare with snapshot', async () => {
  const { toJSON } = await render(
    <Chat
      messages={messages}
      onSend={() => {}}
      user={{
        _id: 1,
      }}
      colorScheme='dark'
    />
  )
  await waitForRows()

  expect(normalizeGestureHandlerTags(toJSON())).toMatchSnapshot()
})

const findKeyboardProviders = (tree: any): any[] => {
  if (tree == null || typeof tree !== 'object')
    return []

  const children = (Array.isArray(tree) ? tree : tree.children ?? []) as any[]
  const nested = children.flatMap(findKeyboardProviders)

  return tree.type === 'KeyboardProvider' ? [tree, ...nested] : nested
}

it('mounts its own KeyboardProvider when the app has none', async () => {
  const { toJSON } = await render(
    <Chat messages={messages} onSend={() => {}} user={{ _id: 1 }} />
  )

  expect(findKeyboardProviders(toJSON())).toHaveLength(1)
})

it('reuses the app KeyboardProvider instead of nesting a second one (#11)', async () => {
  const { toJSON } = await render(
    <KeyboardContext.Provider value={mountedKeyboardProvider}>
      <Chat messages={messages} onSend={() => {}} user={{ _id: 1 }} />
    </KeyboardContext.Provider>
  )

  expect(findKeyboardProviders(toJSON())).toHaveLength(0)
})

const findKeyboardOffset = (tree: any): number | undefined => {
  if (tree == null || typeof tree !== 'object')
    return undefined

  if (tree.props?.keyboardOffset !== undefined)
    return tree.props.keyboardOffset

  const children = (Array.isArray(tree) ? tree : tree.children ?? []) as any[]

  return children.reduce<number | undefined>(
    (found, child) => found ?? findKeyboardOffset(child),
    undefined
  )
}

// Measures the chat at `top` in the window, `height` tall, and lays it out.
const renderMeasuredChat = async (top: number, height: number, element: React.ReactElement) => {
  const measureInWindow = jest
    .spyOn(View.prototype as unknown as { measureInWindow: unknown }, 'measureInWindow' as never)
    .mockImplementation(((callback: (x: number, y: number, width: number, height: number) => void) => {
      callback(0, top, 400, height)
    }) as never)

  try {
    const view = await render(element)
    await fireEvent(view.getByTestId('GC_WRAPPER'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height } },
    })
    await waitForRows()
    return view
  } finally {
    measureInWindow.mockRestore()
  }
}

it('leaves out the part of the keyboard below the chat, wherever the chat starts (#11)', async () => {
  // A chat below a navigation header, ending 50 above the window's bottom (a tab bar): the
  // keyboard reaches into it by its height less those 50.
  const windowHeight = Dimensions.get('window').height
  const { toJSON } = await renderMeasuredChat(
    120,
    windowHeight - 120 - 50,
    <Chat messages={messages} onSend={() => {}} user={{ _id: 1 }} />
  )

  expect(findKeyboardOffset(toJSON())).toBe(50)
})

it('lets `keyboardAvoidingViewProps` say where the chat starts', async () => {
  const windowHeight = Dimensions.get('window').height
  const { toJSON } = await renderMeasuredChat(
    0,
    windowHeight - 100,
    <Chat
      messages={messages}
      onSend={() => {}}
      user={{ _id: 1 }}
      keyboardAvoidingViewProps={{ keyboardVerticalOffset: 64 }}
    />
  )

  expect(findKeyboardOffset(toJSON())).toBe(36)
})

it('keeps the list unpadded by the keyboard when `keyboardAvoidingViewProps.enabled` is false', async () => {
  const { toJSON } = await renderMeasuredChat(
    0,
    700,
    <Chat messages={messages} onSend={() => {}} user={{ _id: 1 }} keyboardAvoidingViewProps={{ enabled: false }} />
  )

  expect(findKeyboardOffset(toJSON())).toBeUndefined()
})

it('skips the KeyboardProvider when `enableKeyboardProvider` is false', async () => {
  const { toJSON } = await render(
    <Chat messages={messages} onSend={() => {}} user={{ _id: 1 }} enableKeyboardProvider={false} />
  )

  expect(findKeyboardProviders(toJSON())).toHaveLength(0)
})

it('does not force the system bars translucent on the app window (#2755)', async () => {
  // Those props tell Android "the app already draws behind the system bars", and the
  // provider answers by zeroing the activity content view's margins - a window-level
  // change it never undoes, so the host app stays under the navigation bar after the
  // chat screen is gone. Only the app knows whether it is edge-to-edge.
  const [provider] = findKeyboardProviders(
    (await render(<Chat messages={messages} onSend={() => {}} user={{ _id: 1 }} />)).toJSON()
  )

  expect(provider.props.statusBarTranslucent).toBeUndefined()
  expect(provider.props.navigationBarTranslucent).toBeUndefined()
})

it('still lets `keyboardProviderProps` set the translucency explicitly', async () => {
  const [provider] = findKeyboardProviders(
    (await render(
      <Chat
        messages={messages}
        onSend={() => {}}
        user={{ _id: 1 }}
        keyboardProviderProps={{ statusBarTranslucent: true, navigationBarTranslucent: true }}
      />
    )).toJSON()
  )

  expect(provider.props.statusBarTranslucent).toBe(true)
  expect(provider.props.navigationBarTranslucent).toBe(true)
})


it('mounts the message list immediately when deferral is disabled', async () => {
  const frame = jest.spyOn(global, 'requestAnimationFrame').mockImplementation(() => 0)
  try {
    const view = await render(<Chat messages={messages} user={{ _id: 1 }} deferMessageListMount={false} listProps={{ testID: 'immediate-list' }} />)
    expect(view.getByTestId('immediate-list', { includeHiddenElements: true })).toBeTruthy()
  } finally {
    frame.mockRestore()
  }
})
