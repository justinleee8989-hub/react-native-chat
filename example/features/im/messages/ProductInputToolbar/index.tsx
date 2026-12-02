import React, { useCallback, useState } from 'react'
import { Keyboard, Platform, Pressable, View, useWindowDimensions } from 'react-native'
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
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { reportError } from '../../application/store'
import { useT } from '../../i18n'
import { useProductLayout } from '../../ui/preferences'
import { ProductIcon } from '../../ui/ProductIcon'
import { useProductTheme } from '../../ui/theme'
import { ProductReplyPreview } from '../ProductMessageParts'
import { ProductRecording } from '../ProductRecording'
import { EmojiPanel } from './EmojiPanel'
import { styles } from './styles'
import type { ProductInputToolbarProps } from './types'
import { useComposerSize } from './useComposerSize'

export function ProductInputToolbar (props: ProductInputToolbarProps) {
  const tr = useT()
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  const insets = useSafeAreaInsets()
  // The home indicator's space stays under the composer, and the keyboard covers it: the chat
  // lifts the composer by the keyboard less this space, so the composer keeps its height and the
  // list above it does not resize while the keyboard moves.
  const bottomInset = desktop ? 0 : insets.bottom
  const safeArea = { paddingBottom: bottomInset }
  useComposerBottomInset(bottomInset)
  const [recording, setRecording] = useState(false)
  const composerSize = useComposerSize(props)
  const startRecording = useCallback(() => {
    setPanel(undefined)
    Keyboard.dismiss()
  }, [])
  const canRecord =
    isVoiceRecordingAvailable &&
    props.audioRecording !== false &&
    (typeof props.audioRecording !== 'object' || props.audioRecording.isEnabled !== false)
  // The emoji grid's columns come from this width. Starting from a guess (360), the panel opened with
  // 9 columns and reflowed to 8 a frame later, once it was measured: it starts from the window's.
  const { width: windowWidth } = useWindowDimensions()
  const [panelWidth, setPanelWidth] = useState(() => Math.min(920, windowWidth))
  const [panel, setPanel] = useState<'more' | 'emoji'>()
  // A tap on the chat closes the panel, as it closes the keyboard.
  const closePanel = useCallback(() => setPanel(undefined), [])
  useCloseOnChatTap(panel ? closePanel : undefined)
  const dispatch = (message: Partial<IMessage> | Partial<IMessage>[], reset: boolean) => {
    const onSend = (
      props as InputToolbarProps<IMessage> & {
        onSend?: (message: Partial<IMessage> | Partial<IMessage>[], reset: boolean) => void
      }
    ).onSend
    onSend?.(message, reset)
    setPanel(current => (current === 'more' ? undefined : current))
  }
  const attachments = typeof props.attachments === 'object' ? props.attachments : undefined
  const composerRef = (props.textInputProps as { ref?: React.RefObject<{ focus?: () => void } | null> } | undefined)?.ref
  const toggle = (next: 'more' | 'emoji') => {
    // The emoji button shows the keyboard while its panel is open: pressed then, it brings the
    // keyboard back in the panel's place, as the system's emoji key does.
    if (next === 'emoji' && panel === 'emoji' && composerRef?.current?.focus) {
      setPanel(undefined)
      composerRef.current.focus()
      return
    }
    Keyboard.dismiss()
    setPanel(current => (current === next ? undefined : next))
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
      accessibilityState={{ busy: !!props.accessPending }}
      style={[styles.container, { backgroundColor: t.bg, borderColor: t.line }, safeArea]}
    >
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
                  setPanel(undefined)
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
      {attachments?.renderAttachmentMenu?.({
        visible: panel === 'more',
        onClose: () => setPanel(undefined),
        tabs: attachments.tabs || ['gallery', 'camera', 'file'],
        onSend: send,
      })}
      {panel === 'emoji' && (
        <EmojiPanel
          panelWidth={panelWidth}
          setPanelWidth={setPanelWidth}
          text={props.text}
          onChangeText={props.textInputProps?.onChangeText}
        />
      )}
    </Animated.View>
  )
}
