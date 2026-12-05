import React from 'react'
import { AppState, Keyboard, Platform, TextInput, View } from 'react-native'
import { act, fireEvent, render, renderHook } from '@testing-library/react-native'
import { State } from 'react-native-gesture-handler'
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils'
import { KeyboardController } from 'react-native-keyboard-controller'

import { Chat, IMessage, MessageMenuItem, getChatCapabilities, toggleReaction, useChatMessages } from '..'
import { buildDefaultMessageActions, DEFAULT_MESSAGE_ACTION_KEYS } from '../components/defaultMessageActions'
import { createMessageHighlightStore } from '../components/messageHighlight'
import { defaultLabels } from '../i18n'
import { waitForRows } from './waitForRows'

const mockSetStringAsync = jest.fn(() => Promise.resolve(true))
jest.mock('expo-clipboard', () => ({
  setStringAsync: (text: string) => mockSetStringAsync(text),
}), { virtual: true })

const ME = { _id: 1, name: 'Me' }
/** Where the swipe takes over from the list, 0.4cm (`getPixelsInCM(0.4f)`). */
const SWIPE_TAKEOVER = 25
const ALICE = { _id: 2, name: 'Alice' }
const BOB = { _id: 3, name: 'Bob' }

const message = (id: number, user = ALICE, text = `message ${id}`): IMessage => ({
  _id: id,
  text,
  user,
  createdAt: new Date(2024, 0, 1, 12, id).getTime(),
})

const clipboard = { setString: jest.fn() }

const build = (overrides: Partial<Parameters<typeof buildDefaultMessageActions>[0]> = {}) =>
  buildDefaultMessageActions({
    message: message(1, ME),
    user: ME,
    labels: defaultLabels,
    keys: DEFAULT_MESSAGE_ACTION_KEYS,
    clipboard,
    onReply: jest.fn(),
    onEdit: jest.fn(),
    onForward: jest.fn(),
    onPin: jest.fn(),
    onDelete: jest.fn(),
    ...overrides,
  })

describe('default message actions', () => {
  it('offers the default set in order, with icons and a plain Delete', () => {
    const items = build()
    expect(items.map(item => item.key)).toEqual(['reply', 'copy', 'forward', 'pin', 'edit', 'delete'])
    expect(items.map(item => item.label)).toEqual(['Reply', 'Copy', 'Forward', 'Pin', 'Edit', 'Delete'])
    expect(items.every(item => typeof item.icon === 'function')).toBe(true)
    expect(items.find(item => item.key === 'delete')!.destructive).toBeFalsy()
  })

  it('shows each action only when it can work', () => {
    expect(build({ onReply: undefined, onForward: undefined, onPin: undefined, onDelete: undefined }).map(i => i.key))
      .toEqual(['copy', 'edit'])
    // A pinned message offers Unpin.
    expect(build({ message: { ...message(1, ME), isPinned: true } }).find(i => i.key === 'pin')!.label).toBe('Unpin')
    // Someone else's message cannot be edited.
    expect(build({ message: message(1, ALICE) }).map(i => i.key)).not.toContain('edit')
    // Nothing to copy or edit without text.
    expect(build({ message: { ...message(1, ME), text: '', image: 'x' } }).map(i => i.key))
      .toEqual(['reply', 'forward', 'pin', 'delete'])
    // No clipboard peer, no Copy.
    expect(build({ clipboard: null }).map(i => i.key)).not.toContain('copy')
    // System messages get no menu.
    expect(build({ message: { ...message(1, ME), system: true } })).toEqual([])
  })

  it('follows the keys it is given, in their order', () => {
    expect(build({ keys: ['delete', 'reply'] }).map(i => i.key)).toEqual(['delete', 'reply'])
  })

  it('copies the text through the clipboard', () => {
    build().find(item => item.key === 'copy')!.onPress()
    expect(clipboard.setString).toHaveBeenCalledWith('message 1')
  })
})

describe('Chat.toggleReaction', () => {
  const base = [message(1), message(2)]

  it('adds, then takes back, a reaction without touching other messages', () => {
    const added = Chat.toggleReaction(base, 1, '👍', ME._id)
    expect(added[0].reactions).toEqual([{ emoji: '👍', userIds: [1] }])
    expect(added[1]).toBe(base[1])
    expect(base[0].reactions).toBeUndefined()

    const removed = toggleReaction(added, 1, '👍', ME._id)
    expect(removed[0].reactions).toEqual([])
  })

  it('joins an existing reaction and keeps other users in it', () => {
    const withAlice = toggleReaction(base, 1, '❤️', ALICE._id)
    const both = toggleReaction(withAlice, 1, '❤️', ME._id)
    expect(both[0].reactions).toEqual([{ emoji: '❤️', userIds: [2, 1] }])
    expect(toggleReaction(both, 1, '❤️', ME._id)[0].reactions).toEqual([{ emoji: '❤️', userIds: [2] }])
  })

  it('keeps up to three of the user\'s reactions by default, replacing the oldest past that', () => {
    let messages = toggleReaction(base, 1, '👍', ME._id)
    messages = toggleReaction(messages, 1, '🔥', ME._id)
    messages = toggleReaction(messages, 1, '❤️', ME._id)
    expect(messages[0].reactions?.map(reaction => reaction.emoji)).toEqual(['👍', '🔥', '❤️'])
    expect(toggleReaction(messages, 1, '🎉', ME._id)[0].reactions?.map(reaction => reaction.emoji)).toEqual(['🔥', '❤️', '🎉'])
  })

  it('replaces the user\'s reaction with maxPerUser 1', () => {
    const first = toggleReaction(base, 1, '👍', ME._id)
    expect(toggleReaction(first, 1, '🔥', ME._id, { maxPerUser: 1 })[0].reactions).toEqual([{ emoji: '🔥', userIds: [1] }])
  })
})

describe('useChatMessages', () => {
  it('wires send, edit, delete and reactions to local state', async () => {
    const { result } = await renderHook(() => useChatMessages({ initialMessages: [message(1)], user: ME }))

    await act(() => result.current.chatProps.onSend([message(2, ME)]))
    expect(result.current.messages.map(m => m._id)).toEqual([2, 1])

    await act(() => result.current.chatProps.onEditMessage(result.current.messages[0], 'edited'))
    expect(result.current.messages[0].text).toBe('edited')

    await act(() => result.current.chatProps.reactions.onReactionPress(result.current.messages[1], '👍'))
    expect(result.current.messages[1].reactions).toEqual([{ emoji: '👍', userIds: [1] }])

    await act(() => result.current.chatProps.onDeleteMessage(result.current.messages[0]))
    expect(result.current.messages.map(m => m._id)).toEqual([1])
  })
})

describe('message highlight store', () => {
  it('flashes one message at a time and clears itself', () => {
    jest.useFakeTimers()
    try {
      const store = createMessageHighlightStore()
      const listener = jest.fn()
      store.subscribe(listener)

      store.highlight(5)
      expect(store.getToken(5)).toBe(1)
      expect(store.getToken(6)).toBe(0)
      store.highlight(5)
      expect(store.getToken(5)).toBe(2)

      jest.advanceTimersByTime(2500)
      expect(store.getToken(5)).toBe(0)
      expect(listener).toHaveBeenCalledTimes(3)
      store.dispose()
    } finally {
      jest.useRealTimers()
    }
  })
})

it('reports capabilities from the installed peers', () => {
  const capabilities = getChatCapabilities()
  expect(capabilities.clipboard).toBe(true)
  expect(Object.values(capabilities).every(value => typeof value === 'boolean')).toBe(true)
})

const mountChat = async (ui: React.ReactElement) => {
  // Lands the keyboard-offset measurement at once, so the chat is revealed.
  jest
    .spyOn(View.prototype as unknown as { measureInWindow: unknown }, 'measureInWindow' as never)
    .mockImplementation(((callback: (x: number, y: number) => void) => callback(0, 0)) as never)
  const utils = await render(ui)
  await fireEvent(utils.getByTestId('GC_WRAPPER'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
  })
  await waitForRows()
  return utils
}

const longPress = () => act(() => {
  fireGestureHandler(getByGestureTestId('message-long-press'), [
    { state: State.BEGAN },
    { state: State.ACTIVE },
    { state: State.END },
  ])
})

const settle = () => act(async () => {
  await new Promise(resolve => setTimeout(resolve, 50))
})

describe('Chat defaults', () => {
  it('opens the menu with Reply and Copy on long-press, with nothing configured', async () => {
    const { getByText } = await mountChat(
      <Chat messages={[message(1)]} onSend={() => {}} user={ME} />
    )

    await longPress()
    expect(getByText('Reply')).toBeTruthy()
    expect(getByText('Copy')).toBeTruthy()

    await fireEvent.press(getByText('Copy'))
    await settle()
    expect(mockSetStringAsync).toHaveBeenCalledWith('message 1')
  })

  it('hands a messageActions function the defaults to extend', async () => {
    const custom: MessageMenuItem = { label: 'Report', onPress: jest.fn() }
    const messageActions = jest.fn((_m: IMessage, defaults: MessageMenuItem[]) =>
      [...defaults.filter(item => item.key !== 'copy'), custom])

    const { getByText, queryByText } = await mountChat(
      <Chat messages={[message(1)]} onSend={() => {}} user={ME} messageActions={messageActions} />
    )

    await longPress()
    expect(getByText('Reply')).toBeTruthy()
    expect(getByText('Report')).toBeTruthy()
    expect(queryByText('Copy')).toBeNull()
  })

  it('leaves long-press to an app that already handles it', async () => {
    const onLongPressMessage = jest.fn()
    const { getByText, queryByText } = await mountChat(
      <Chat messages={[message(1)]} onSend={() => {}} user={ME} onLongPressMessage={onLongPressMessage} />
    )

    await fireEvent(getByText('message 1'), 'longPress')
    expect(onLongPressMessage).toHaveBeenCalled()
    expect(queryByText('Reply')).toBeNull()
  })

  it('edits your own message: Edit fills the composer and Send saves through onEditMessage', async () => {
    const onSend = jest.fn()
    const onEditMessage = jest.fn()
    const { getByText, getByDisplayValue, queryByText } = await mountChat(
      <Chat messages={[message(1, ME, 'typo')]} onSend={onSend} user={ME} onEditMessage={onEditMessage} isMultiline={false} />
    )

    await longPress()
    await fireEvent.press(getByText('Edit'))
    await settle()

    expect(getByText('Editing')).toBeTruthy()
    const input = getByDisplayValue('typo')
    await fireEvent.changeText(input, 'fixed')
    await fireEvent(input, 'submitEditing')

    expect(onEditMessage).toHaveBeenCalledWith(expect.objectContaining({ _id: 1 }), 'fixed')
    expect(onSend).not.toHaveBeenCalled()
    await settle()
    expect(queryByText('Editing')).toBeNull()
  })

  it('keeps a failed async edit for retry and waits before restoring the draft', async () => {
    let rejectSave!: (error: Error) => void
    const onEditMessage = jest.fn().mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
      rejectSave = reject
    })).mockResolvedValueOnce(undefined)
    const { getByText, getByDisplayValue, queryByText } = await mountChat(
      <Chat messages={[message(1, ME, 'typo')]} user={ME} initialText='draft' onEditMessage={onEditMessage} isMultiline={false} />
    )
    await longPress()
    await fireEvent.press(getByText('Edit'))
    await settle()
    await fireEvent.changeText(getByDisplayValue('typo'), 'fixed')
    await fireEvent(getByDisplayValue('fixed'), 'submitEditing')
    expect(getByText('Editing')).toBeTruthy()
    await act(async () => {
      rejectSave(new Error('offline'))
    })
    expect(getByDisplayValue('fixed')).toBeTruthy()
    await fireEvent(getByDisplayValue('fixed'), 'submitEditing')
    await settle()
    expect(onEditMessage).toHaveBeenCalledTimes(2)
    expect(queryByText('Editing')).toBeNull()
    expect(getByDisplayValue('draft')).toBeTruthy()
  })

  describe('the keyboard after an edit', () => {
    const isFocused = (TextInput as unknown as { prototype: { isFocused: jest.Mock } }).prototype.isFocused
    let dismiss: jest.SpyInstance
    beforeEach(() => {
      dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {})
    })
    afterEach(() => {
      dismiss.mockRestore()
      isFocused.mockReset()
    })
    const saveEdit = async (onEditMessage: jest.Mock = jest.fn()) => {
      const utils = await mountChat(
        <Chat messages={[message(1, ME, 'typo')]} user={ME} onEditMessage={onEditMessage} isMultiline={false} />
      )
      await longPress()
      await fireEvent.press(utils.getByText('Edit'))
      await settle()
      await fireEvent.changeText(utils.getByDisplayValue('typo'), 'fixed')
      await fireEvent(utils.getByDisplayValue('fixed'), 'submitEditing')
      await settle()
      return utils
    }

    it('closes it again when the edit started while reading', async () => {
      await saveEdit()
      expect(dismiss).toHaveBeenCalledTimes(1)
    })

    it('keeps it up when the edit started while typing', async () => {
      isFocused.mockReturnValue(true)
      await saveEdit()
      expect(dismiss).not.toHaveBeenCalled()
    })

    it('keeps it up while a failed save waits for a retry', async () => {
      const onEditMessage = jest.fn(() => Promise.reject(new Error('offline')))
      const { getByText } = await saveEdit(onEditMessage)
      expect(getByText('Editing')).toBeTruthy()
      expect(dismiss).not.toHaveBeenCalled()
    })

    it('keeps it up when a reply takes the edit\'s place', async () => {
      const { getByText } = await mountChat(
        <Chat messages={[message(1, ME, 'typo')]} user={ME} onEditMessage={jest.fn()} isMultiline={false} />
      )
      await longPress()
      await fireEvent.press(getByText('Edit'))
      await settle()
      await longPress()
      await fireEvent.press(getByText('Reply'))
      await settle()
      expect(dismiss).not.toHaveBeenCalled()
    })
  })

  // Android shows the keyboard only for the window that has the focus, which the menu (a Modal) has
  // until it is gone, and the input kept its focus under it, so focusing it again did nothing; a
  // reply or edit from the menu left the input with its cursor but no keyboard.
  describe('the keyboard on Android', () => {
    const input = (TextInput as unknown as { prototype: Record<'isFocused' | 'focus' | 'blur', jest.Mock> }).prototype
    let addListener: jest.SpyInstance
    const lastListener = (type: string): () => void => addListener.mock.calls.filter(call => call[0] === type).at(-1)[1]
    let os: typeof Platform.OS
    beforeEach(() => {
      os = Platform.OS
      Platform.OS = 'android'
      addListener = jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }))
    })
    afterEach(() => {
      Platform.OS = os
      addListener.mockRestore()
      input.isFocused.mockReset()
    })
    const reply = async (isWindowFocused: boolean) => {
      const { getByText } = await mountChat(
        <Chat messages={[message(1, ME, 'hi')]} user={ME} isMultiline={false} />
      )
      await longPress()
      if (!isWindowFocused)
        await act(() => lastListener('blur')())
      // Focused under the menu, which put its keyboard away.
      input.isFocused.mockReturnValue(true)
      input.focus.mockClear()
      input.blur.mockClear()
      await fireEvent.press(getByText('Reply'))
      await settle()
    }

    it('asks for it once the menu has given the window back', async () => {
      await reply(false)
      expect(input.focus).not.toHaveBeenCalled()
      await act(() => lastListener('focus')())
      expect(input.blur).toHaveBeenCalledTimes(1)
      expect(input.focus).toHaveBeenCalledTimes(1)
    })

    it('asks for it at once when the window already has its focus', async () => {
      await reply(true)
      expect(input.blur).toHaveBeenCalledTimes(1)
      expect(input.focus).toHaveBeenCalledTimes(1)
    })

    // Back puts the keyboard away but leaves the input focused, so only the keyboard tells whether
    // someone was typing when the menu opened.
    it.each([
      ['closes it again after an edit started with the keyboard put away by Back', false, 1],
      ['keeps it up after an edit started while typing', true, 0],
    ])('%s', async (_, wasKeyboardUp, dismissals) => {
      const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {})
      const isVisible = jest.spyOn(KeyboardController, 'isVisible').mockReturnValue(wasKeyboardUp)
      input.isFocused.mockReturnValue(true)
      const utils = await mountChat(
        <Chat messages={[message(1, ME, 'typo')]} user={ME} onEditMessage={jest.fn()} isMultiline={false} />
      )
      await longPress()
      await act(() => lastListener('blur')())
      isVisible.mockReturnValue(false)
      await fireEvent.press(utils.getByText('Edit'))
      await settle()
      await act(() => lastListener('focus')())
      await fireEvent.changeText(utils.getByDisplayValue('typo'), 'fixed')
      await fireEvent(utils.getByDisplayValue('fixed'), 'submitEditing')
      await settle()
      expect(dismiss).toHaveBeenCalledTimes(dismissals)
      dismiss.mockRestore()
      isVisible.mockRestore()
    })
  })

  it('sets the draft aside while editing and brings it back, reporting only the draft', async () => {
    const onDraftChange = jest.fn()
    const { getByText, getByDisplayValue } = await mountChat(
      <Chat messages={[message(1, ME, 'typo')]} onSend={jest.fn()} user={ME} onEditMessage={jest.fn()} onDraftChange={onDraftChange} initialText='my draft' isMultiline={false} />
    )
    await settle()
    expect(getByDisplayValue('my draft')).toBeTruthy()

    await longPress()
    await fireEvent.press(getByText('Edit'))
    await settle()
    const input = getByDisplayValue('typo')
    await fireEvent.changeText(input, 'fixed')
    await fireEvent(input, 'submitEditing')
    await settle()

    // The edited text was never reported as the draft, and the draft is back in the composer.
    expect(onDraftChange).not.toHaveBeenCalled()
    expect(getByDisplayValue('my draft')).toBeTruthy()

    await fireEvent.changeText(getByDisplayValue('my draft'), 'my draft!')
    expect(onDraftChange).toHaveBeenLastCalledWith('my draft!')
  })

  it('edits messages in a controlled composer and restores the controlled draft', async () => {
    const onDraftChange = jest.fn()
    const onEditMessage = jest.fn()
    const { getByText, getByDisplayValue, queryByText } = await mountChat(
      <Chat messages={[message(1, ME, 'typo')]} onSend={jest.fn()} user={ME} text='my draft' onDraftChange={onDraftChange} onEditMessage={onEditMessage} isMultiline={false} />
    )

    await longPress()
    await fireEvent.press(getByText('Edit'))
    await settle()
    const input = getByDisplayValue('typo')
    await fireEvent.changeText(input, 'fixed')
    expect(getByDisplayValue('fixed')).toBeTruthy()
    await fireEvent(input, 'submitEditing')
    await settle()

    expect(onEditMessage).toHaveBeenCalledWith(expect.objectContaining({ _id: 1 }), 'fixed')
    expect(queryByText('Editing')).toBeNull()
    expect(getByDisplayValue('my draft')).toBeTruthy()
    expect(onDraftChange).not.toHaveBeenCalledWith('fixed')
  })

  // The composer's own text only follows the app's while editing, so after a cancelled edit it
  // still held that edit, and cancelling the next one put it back as the draft.
  it('restores the controlled draft when a second edit is given up too', async () => {
    const onDraftChange = jest.fn()
    const { getByText, getByDisplayValue } = await mountChat(
      <Chat messages={[message(1, ME, 'typo')]} onSend={jest.fn()} user={ME} text='my draft' onDraftChange={onDraftChange} onEditMessage={jest.fn()} isMultiline={false} />
    )

    for (let i = 0; i < 2; i++) {
      await longPress()
      await fireEvent.press(getByText('Edit'))
      await settle()
      expect(getByDisplayValue('typo')).toBeTruthy()
      // A reply taking the edit's place cancels it.
      await longPress()
      await fireEvent.press(getByText('Reply'))
      await settle()
    }

    expect(getByDisplayValue('my draft')).toBeTruthy()
    expect(onDraftChange).not.toHaveBeenCalled()
  })

  it('reports clearing a restored controlled draft', async () => {
    const onDraftChange = jest.fn()
    const { getByDisplayValue } = await mountChat(
      <Chat messages={[]} onSend={jest.fn()} user={ME} text='restored draft' onDraftChange={onDraftChange} isMultiline={false} />
    )

    await settle()
    await fireEvent.changeText(getByDisplayValue('restored draft'), '')

    expect(onDraftChange).toHaveBeenLastCalledWith('')
  })

  it('turns reactions on once onReactionPress is passed', async () => {
    const { getByText } = await mountChat(
      <Chat messages={[message(1)]} onSend={() => {}} user={ME} reactions={{ onReactionPress: jest.fn() }} />
    )

    await longPress()
    expect(getByText('👍')).toBeTruthy()
  })

  it('shows avatars and names only in a group chat', async () => {
    const group = await mountChat(
      <Chat messages={[message(2, BOB), message(1)]} onSend={() => {}} user={ME} />
    )
    expect(group.getByText('Alice')).toBeTruthy()
    expect(group.getByText('Bob')).toBeTruthy()
    // Initials avatars.
    expect(group.getByText('A')).toBeTruthy()
  })

  it('hides avatars and names in a one-to-one chat', async () => {
    const { getByText, queryByText } = await mountChat(
      <Chat messages={[message(2), message(1)]} onSend={() => {}} user={ME} />
    )
    expect(getByText('message 2')).toBeTruthy()
    expect(queryByText('Alice')).toBeNull()
    expect(queryByText('A')).toBeNull()
  })

  it('replies on a swipe past the 50pt threshold, and not before', async () => {
    const { getByText, queryByText } = await mountChat(
      <Chat messages={[message(1)]} onSend={() => {}} user={ME} />
    )

    const swipe = (translationX: number) => act(() => {
      fireGestureHandler(getByGestureTestId('swipe-to-reply'), [
        { state: State.BEGAN, translationX: 0 },
        { state: State.ACTIVE, translationX: -SWIPE_TAKEOVER },
        { state: State.ACTIVE, translationX },
        { state: State.END, translationX },
      ])
    })

    // 25pt to take over, then 40pt of travel: short of the threshold.
    await swipe(-65)
    expect(queryByText('Replying to Alice')).toBeNull()

    await swipe(-90)
    expect(getByText('Replying to Alice')).toBeTruthy()
  })

  it('jumps to the quoted message and flashes it when the quote is tapped', async () => {
    const original = message(1)
    const answer: IMessage = {
      ...message(2, ME, 'answer'),
      replyMessage: { _id: original._id, text: original.text, user: original.user },
    }
    const { getAllByText, queryByTestId, getByTestId } = await mountChat(
      <Chat messages={[answer, original]} onSend={() => {}} user={ME} />
    )

    expect(queryByTestId('message-highlight')).toBeNull()
    // The quote repeats the original's text. The list renders oldest first, so the original
    // comes first and the quote inside the answer is the last match.
    const matches = getAllByText('message 1')
    await fireEvent.press(matches[matches.length - 1])
    expect(getByTestId('message-highlight')).toBeTruthy()
  })

  it('gives the reactions bar an expand button with the built-in emoji grid, unless turned off', async () => {
    const reactions = { onReactionPress: jest.fn() }
    const withGrid = await mountChat(<Chat messages={[message(1)]} onSend={() => {}} user={ME} reactions={reactions} />)
    await longPress()
    await fireEvent.press(withGrid.getByLabelText('more reactions'))
    expect(withGrid.getByLabelText('Search Emoji')).toBeTruthy()
    await withGrid.unmount()

    const without = await mountChat(
      <Chat messages={[message(1)]} onSend={() => {}} user={ME} reactions={{ ...reactions, renderExpandedPicker: null }} />
    )
    await longPress()
    expect(without.getByLabelText('👍')).toBeTruthy()
    expect(without.queryByLabelText('more reactions')).toBeNull()
  })
})
