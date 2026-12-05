import React, { RefObject, useCallback, useInsertionEffect, useRef, useState } from 'react'
import { Keyboard, TextInput } from 'react-native'
import { IMessage, ReplyMessage } from '../Models'
import { createStore } from '../store'
import { ChatProps } from './types'
import { useComposerFocus } from './useComposerFocus'

/**
 * What the composer holds: the typed text, the reply, the message being edited and the draft set
 * aside while editing. Each lives in a store `ComposerHost` reads, so none of them re-renders
 * `Chat`.
 */
export function useComposerState<TMessage extends IMessage> (
  props: ChatProps<TMessage>,
  textInputRef: RefObject<React.ComponentRef<typeof TextInput>>
) {
  const { reply } = props

  // Extract reply props for internal use
  const replyMessageProp = reply?.message
  const onClearReply = reply?.onClear
  const onSwipeToReply = reply?.swipe?.onSwipe

  // The typed text, read by `ComposerHost` alone: a keystroke must not re-render `Chat`.
  const [textStore] = useState(() => createStore<string>(props.text || props.initialText || ''))
  // The reply (when the app does not control it) and the message being edited live in stores
  // the composer reads, so starting or dropping either re-renders the composer and not `Chat`.
  const [replyStore] = useState(() => createStore<ReplyMessage | null>(null))
  // The message being edited in the composer (edit mode), or null.
  const [editStore] = useState(() => createStore<TMessage | null>(null))

  // Use controlled or uncontrolled reply state
  const isReplyControlled = replyMessageProp !== undefined
  const getReplyMessage = useCallback(
    () => (isReplyControlled ? replyMessageProp : replyStore.get()) ?? null,
    [isReplyControlled, replyMessageProp, replyStore]
  )

  const getTextFromProp = useCallback(
    (fallback: string) => {
      if (props.text === undefined)
        return fallback

      return props.text
    },
    [props.text]
  )

  const isReplyEnabled = reply?.isEnabled !== false
  const onReply = reply?.onReply
  const onReplyRef = useRef(onReply)
  useInsertionEffect(() => {
    onReplyRef.current = onReply
  })

  const { focusComposer, isTyping } = useComposerFocus(textInputRef)

  // A reply replaces an edit in progress.
  const cancelEdit = useRef<() => void>(() => {})

  const startReply = useCallback(
    (message: TMessage) => {
      cancelEdit.current()

      if (replyMessageProp === undefined)
        // Uncontrolled mode: manage state internally
        replyStore.set({
          _id: message._id,
          text: message.text,
          user: message.user,
          image: message.image,
          audio: message.audio,
        })

      onReplyRef.current?.(message)
      focusComposer()
    },
    [replyMessageProp, focusComposer, replyStore]
  )

  const handleSwipeToReply = useCallback(
    (message: TMessage) => {
      startReply(message)
      onSwipeToReply?.(message)
    },
    [startReply, onSwipeToReply]
  )

  const clearReply = useCallback(() => {
    if (replyMessageProp === undefined)
      // Uncontrolled mode: manage state internally
      replyStore.set(null)

    onClearReply?.()
  }, [replyMessageProp, onClearReply, replyStore])

  // Edit mode: the message's text goes into the composer under an "Editing"
  // banner, and sending saves it instead of posting a new message. Text changes go through
  // `_onChangeText` (in `useComposerHandlers`), reached through a ref.
  const changeTextRef = useRef<(text: string) => void>(() => {})
  const clearReplyRef = useRef<() => void>(() => {})
  // The draft (what the user typed, never a message being edited): set aside while editing,
  // put back when the edit is saved or cancelled, and reported through `onDraftChange`.
  const isEditingRef = useRef(false)
  const stashedDraftRef = useRef('')
  // Whether the composer was being typed in when the edit started. Edit focuses it; once the edit
  // is over, the keyboard is put back as it was: still up for someone in the middle of a chat,
  // closed again for someone who was only reading.
  const wasTypingRef = useRef(false)
  const draftRef = useRef(props.initialText ?? '')
  const onDraftChange = props.onDraftChange
  const onDraftChangeRef = useRef(onDraftChange)
  useInsertionEffect(() => {
    onDraftChangeRef.current = onDraftChange
    if (!isEditingRef.current && props.text !== undefined)
      draftRef.current = props.text
  })
  const notifyDraft = useCallback((draft: string) => {
    if (isEditingRef.current || draft === draftRef.current)
      return
    draftRef.current = draft
    onDraftChangeRef.current?.(draft)
  }, [])

  const startEdit = useCallback((message: TMessage) => {
    clearReplyRef.current()
    if (!isEditingRef.current) {
      // The app's text when it controls the composer: the store only follows it while editing, so
      // it still held the last edit, which cancelling the next one put back as the draft.
      stashedDraftRef.current = getTextFromProp(textStore.get())
      wasTypingRef.current = isTyping()
    }
    isEditingRef.current = true
    editStore.set(message)
    changeTextRef.current(message.text ?? '')
    focusComposer()
  }, [focusComposer, getTextFromProp, isTyping, textStore, editStore])

  /**
   * Leaves edit mode and gives the composer back the draft from before it, and the keyboard as it
   * was: unless `keepsKeyboard` (something that types next, such as a reply taking the edit's place).
   */
  const restoreDraft = useCallback((keepsKeyboard = false) => {
    isEditingRef.current = false
    const draft = stashedDraftRef.current
    stashedDraftRef.current = ''
    changeTextRef.current(draft)
    if (!keepsKeyboard && !wasTypingRef.current)
      Keyboard.dismiss()
  }, [])

  const leaveEdit = useCallback((keepsKeyboard: boolean) => {
    editStore.set(null)
    restoreDraft(keepsKeyboard)
  }, [restoreDraft, editStore])

  // Takes no argument: it is also the composer's `onCancelEdit`, which may be wired straight to a
  // press handler and so be called with its event.
  const stopEdit = useCallback(() => leaveEdit(false), [leaveEdit])

  useInsertionEffect(() => {
    // The reply taking the edit's place focuses the composer itself.
    cancelEdit.current = () => {
      if (editStore.get())
        leaveEdit(true)
    }
  })

  return {
    textStore,
    replyStore,
    editStore,
    isReplyEnabled,
    getReplyMessage,
    getTextFromProp,
    startReply,
    handleSwipeToReply,
    clearReply,
    notifyDraft,
    startEdit,
    restoreDraft,
    stopEdit,
    changeTextRef,
    clearReplyRef,
  }
}
