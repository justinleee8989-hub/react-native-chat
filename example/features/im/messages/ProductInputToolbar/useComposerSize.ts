import type { Ref } from 'react'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import type { ComposerInputNode, ComposerSize, ProductInputToolbarProps } from './types'

/** The field's height: one line, and the most it grows to before it scrolls. */
const MIN_HEIGHT = 40
const MAX_HEIGHT = 118

export function useComposerSize ({ text, textInputProps }: ProductInputToolbarProps): ComposerSize {
  const [composerHeight, setComposerHeight] = useState(MIN_HEIGHT)
  const [inputWidth, setInputWidth] = useState<number>()
  const inputNodeRef = useRef<ComposerInputNode | null>(null)
  const textInputRef = (textInputProps as { ref?: Ref<unknown> } | undefined)?.ref
  const resizeComposer = useCallback((height: number) => {
    setComposerHeight(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(height))))
  }, [])
  const measureWebComposer = useCallback(() => {
    if (Platform.OS !== 'web')
      return
    const input = inputNodeRef.current?.getNativeRef?.() ?? inputNodeRef.current
    // Measure the natural height before paint, without committing an intermediate single-line layout.
    const previousHeight = input?.style?.height
    if (input?.style)
      input.style.height = '0px'
    const height = input?.scrollHeight
    if (input?.style && previousHeight !== undefined)
      input.style.height = previousHeight
    if (typeof height === 'number' && height > 0)
      resizeComposer(height)
  }, [resizeComposer])
  const attachInputRef = useCallback(
    (input: unknown) => {
      inputNodeRef.current = input as typeof inputNodeRef.current
      if (typeof textInputRef === 'function')
        textInputRef(input)
      else if (textInputRef && typeof textInputRef === 'object')
        (textInputRef as { current: unknown }).current = input
    },
    [textInputRef]
  )
  useLayoutEffect(() => {
    measureWebComposer()
  }, [text, inputWidth, measureWebComposer])
  // Android reports no content size when the text is cleared from outside (a sent message): a
  // tall draft left the empty field at its full height.
  useLayoutEffect(() => {
    if (Platform.OS === 'android' && !text)
      setComposerHeight(MIN_HEIGHT)
  }, [text])

  return {
    ref: attachInputRef,
    // iOS (Fabric) reports a content size only from Yoga's measure, which a fixed height skips: the
    // field never grew past one line. There it sizes itself between the composer's min and this max.
    style: [textInputProps?.style, Platform.OS === 'ios' ? { minHeight: MIN_HEIGHT, maxHeight: MAX_HEIGHT } : { height: composerHeight }],
    onLayout: event => {
      textInputProps?.onLayout?.(event)
      const width = event.nativeEvent.layout.width
      setInputWidth(current => (current === width ? current : width))
    },
    onContentSizeChange: event => {
      textInputProps?.onContentSizeChange?.(event)
      if (Platform.OS !== 'web')
        resizeComposer(event.nativeEvent.contentSize.height)
    },
  }
}
