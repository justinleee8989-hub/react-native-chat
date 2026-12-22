import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Keyboard, Platform, Pressable, View, useWindowDimensions } from 'react-native'
import {
  buildAttachmentMessages,
  InputToolbar,
  Send,
  isVoiceRecordingAvailable,
  useCloseOnChatTap,
  useComposerBottomInset,
  type IMessage,
  type InputToolbarProps,
  type PickedAttachment,
} from '@kesha-antonov/react-native-chat'
import { KeyboardEvents } from 'react-native-keyboard-controller'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { reportError } from '../../application/store'
import { useT } from '../../i18n'
import { useProductLayout } from '../../ui/preferences'
import { ProductIcon } from '../../ui/ProductIcon'
import { useProductTheme } from '../../ui/theme'
import { productMetrics } from '../../ui/tokens'
import { ProductReplyPreview } from '../ProductMessageParts'
import { ProductRecording } from '../ProductRecording'
import { EmojiPanel } from './EmojiPanel'
import { styles } from './styles'
import type { ProductInputToolbarProps } from './types'
import { useComposerSize } from './useComposerSize'
import { usePanelSlot } from './usePanelSlot'

export function ProductInputToolbar (props: ProductInputToolbarProps) {
  const tr = useT()
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  const insets = useSafeAreaInsets()
  // The home indicator's space stays under the composer, and the keyboard covers it: the chat
  // lifts the composer by the keyboard less this space, so the composer keeps its height and the
  // list above it does not resize while the keyboard moves.
  const bottomInset = desktop ? 0 : insets.bottom
  useComposerBottomInset(bottomInset)
  const [recording, setRecording] = useState(false)
  const composerSize = useComposerSize(props)
  const slot = usePanelSlot(bottomInset)
  const { panel, hide: hidePanel } = slot
  const startRecording = useCallback(() => {
    hidePanel()
    Keyboard.dismiss()
  }, [hidePanel])
  const canRecord =
    isVoiceRecordingAvailable &&
    props.audioRecording !== false &&
    (typeof props.audioRecording !== 'object' || props.audioRecording.isEnabled !== false)
  // The emoji grid's columns come from this width. Starting from a guess (360), the panel opened with
  // 9 columns and reflowed to 8 a frame later, once it was measured: it starts from the window's.
  const { width: windowWidth } = useWindowDimensions()
  const [panelWidth, setPanelWidth] = useState(() => Math.min(productMetrics.chatWidth, windowWidth))
  // iOS: a panel as tall as the keyboard it replaces, so trading one for the other leaves the
  // composer where it is. Shorter, the composer stood at the keyboard's height while the chat held
  // for the leaving keyboard, then dropped to the panel half a second later.
  const keyboardSpace = useKeyboardSpace(bottomInset)
  // A tap on the chat closes the panel, as it closes the keyboard.
  useCloseOnChatTap(panel ? hidePanel : undefined)
  const dispatch = (message: Partial<IMessage> | Partial<IMessage>[], reset: boolean) => {
    const onSend = (
      props as InputToolbarProps<IMessage> & {
        onSend?: (message: Partial<IMessage> | Partial<IMessage>[], reset: boolean) => void
      }
    ).onSend
    onSend?.(message, reset)
    if (panel === 'more')
      hidePanel()
  }
  const attachments = typeof props.attachments === 'object' ? props.attachments : undefined
  const composerRef = (props.textInputProps as { ref?: React.RefObject<{ focus?: () => void } | null> } | undefined)?.ref
  const toggle = (next: 'more' | 'emoji') => {
    // The emoji button shows the keyboard while its panel is open: pressed then, it brings the
    // keyboard back in the panel's place, as the system's emoji key does.
    if (next === 'emoji' && panel === 'emoji' && composerRef?.current?.focus) {
      const composer = composerRef.current
      slot.toKeyboard(() => composer.focus?.())
      return
    }
    if (panel === next) {
      Keyboard.dismiss()
      hidePanel()
    } else {
      // Closes the keyboard itself, once the chat holds still for the panel taking its place.
      slot.show(next)
    }
  }
  const send = (picks: PickedAttachment[], caption = '') => {
    void (async () => {
      const result = await attachments?.onPick?.(picks, { caption })
      if (result === null)
        return
      const messages = Array.isArray(result) ? result : buildAttachmentMessages(picks, caption)
      const onSend = (
        props as InputToolbarProps<IMessage> & {
          onSend?: (messages: Partial<IMessage>[], reset: boolean) => void
        }
      ).onSend
      if (messages.length)
        onSend?.(messages, false)
    })().catch(reportError)
  }
  const contextMessage = props.editMessage || props.replyMessage
  return (
    <Animated.View
      testID='product-composer'
      pointerEvents={props.accessPending ? 'none' : 'auto'}
      style={[styles.container, { backgroundColor: t.bg, borderColor: t.line }]}
    >
      {/* The wait is said by an element of its own, gone with it: Android keeps a "busy" read out on
          a view after its busy state is cleared, so on the composer itself it stayed for good. */}
      {props.accessPending && (
        <View accessible accessibilityLabel={tr('common.loading')} accessibilityState={{ busy: true }} style={styles.pending} />
      )}
      {!recording && contextMessage && (
        <ProductReplyPreview
          replyMessage={contextMessage}
          mode={props.editMessage ? 'edit' : 'reply'}
          selfID={props.selfID}
          onClearReply={props.editMessage ? props.onCancelEdit : props.onClearReply}
        />
      )}
      <View style={styles.content}>
        <View style={{ display: recording ? 'none' : 'flex' }}>
          <InputToolbar
            {...props}
            bottomInset={0}
            audioRecording={false}
            videoRecording={false}
            renderReplyPreview={() => null}
            actionsPosition='leading'
            containerStyle={[styles.content, {
              paddingTop: desktop ? 12 : 8,
              paddingBottom: desktop ? 14 : 8,
              paddingLeft: desktop ? 20 : 8,
              paddingRight: desktop ? 20 : 8,
              minHeight: desktop ? 66 : 56,
            }]}
            attachments={false}
            emojiKeyboard={false}
            renderSend={sendProps =>
              canRecord && !props.text?.trim() && !props.editMessage ? (
                <View style={styles.sendPlaceholder} />
              ) : props.savingEdit && props.editMessage ? (
                <View style={[styles.sendButton, { alignItems: 'center', justifyContent: 'center' }]} accessibilityLabel={tr('composer.savingEdit')}>
                  <ActivityIndicator color={t.accent} />
                </View>
              ) : (
                <Send
                  {...sendProps}
                  containerStyle={
                    props.text?.trim()
                      ? styles.sendButton
                      : undefined
                  }
                  onSend={dispatch}
                  sendButtonProps={{ accessibilityLabel: tr('composer.send') }}
                />
              )
            }
            onPressEmoji={() => toggle('emoji')}
            isEmojiPanelOpen={panel === 'emoji'}
            renderActions={() => (
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={tr('composer.moreAttachments')}
                onPress={() => toggle('more')}
                style={[styles.actionButton, {
                  transform: [{ rotate: panel === 'more' ? '45deg' : '0deg' }],
                }]}
              >
                <ProductIcon name='plus' size={26} color={t.text2} />
              </Pressable>
            )}
            textInputProps={
              {
                ...props.textInputProps,
                editable: props.accessPending ? false : props.textInputProps?.editable,
                ...composerSize,
                onKeyPress: event => {
                  props.textInputProps?.onKeyPress?.(event)
                  const key = event.nativeEvent as typeof event.nativeEvent & {
                    shiftKey?: boolean
                    isComposing?: boolean
                    keyCode?: number
                  }
                  if (
                    Platform.OS === 'web' &&
                    key.key === 'Enter' &&
                    !key.shiftKey &&
                    !key.isComposing &&
                    key.keyCode !== 229
                  ) {
                    event.preventDefault()
                    if (props.text?.trim())
                      dispatch({ text: props.text.trim() }, true)
                  }
                },
                onFocus: event => {
                  slot.toKeyboard()
                  props.textInputProps?.onFocus?.(event)
                },
              } as InputToolbarProps<IMessage>['textInputProps']
            }
          />
        </View>
        {canRecord && (
          <ProductRecording
            config={typeof props.audioRecording === 'object' ? props.audioRecording : undefined}
            onSend={dispatch}
            onActiveChange={setRecording}
            onStart={startRecording}
            idleVisible={!props.text?.trim() && !props.editMessage}
          />
        )}
      </View>
      {/* On a phone the panel is drawn below the composer, out of the chat's layout, and the chat
          lifts the composer by it (`usePanelSlot`); on the web it is laid out under the composer. */}
      <Animated.View
        style={slot.isOutOfLayout ? [styles.panelBelow, slot.drawn && { marginTop: -bottomInset, paddingBottom: bottomInset, backgroundColor: t.bg }, slot.fillStyle] : undefined}
        // Not while leaving; the attachment menu's own pickers are windows of their own.
        pointerEvents={slot.drawn && !panel ? 'none' : 'box-none'}
      >
        <View onLayout={slot.onPanelLayout} style={keyboardSpace && slot.drawn ? { minHeight: keyboardSpace } : undefined}>
          {attachments?.renderAttachmentMenu?.({
            visible: slot.drawn === 'more',
            onClose: hidePanel,
            tabs: attachments.tabs || ['gallery', 'camera', 'file'],
            onSend: send,
          })}
          {slot.drawn === 'emoji' && (
            <EmojiPanel
              panelWidth={panelWidth}
              setPanelWidth={setPanelWidth}
              height={keyboardSpace || undefined}
              text={props.text}
              onChangeText={props.textInputProps?.onChangeText}
            />
          )}
        </View>
      </Animated.View>
      {/* The home indicator's space, kept by a view rather than by padding: an absolute child's
          percentage is taken of its parent's size less the padding, so with padding the panel
          above hung from the top of this space rather than from the composer's bottom. */}
      {bottomInset > 0 && <View style={{ height: bottomInset }} />}
    </Animated.View>
  )
}

/** iOS: the height the keyboard last took above the composer's bottom inset (0 before it showed). */
function useKeyboardSpace (bottomInset: number) {
  const [space, setSpace] = useState(0)
  useEffect(() => {
    if (Platform.OS !== 'ios')
      return
    const subscription = KeyboardEvents.addListener('keyboardDidShow', event => {
      const next = Math.round((event?.height ?? 0) - bottomInset)
      if (next > 0)
        setSpace(current => (current === next ? current : next))
    })
    return () => subscription?.remove?.()
  }, [bottomInset])
  return space
}
