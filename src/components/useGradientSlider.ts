import { useMemo, useRef } from 'react'
import Animated, { AnimatedRef, setNativeProps, SharedValue, useAnimatedReaction, useSharedValue } from 'react-native-reanimated'

import { gradientGeometry, type GradientWindowFrame } from './bubbleGradientGeometry'

export type RowPlace = { y: number, height: number } | undefined

// How far past the list's edges a bubble still counts as on screen.
const OFFSCREEN_MARGIN = 16

/**
 * The bubble's bottom edge in points from the top of the list, held at a fixed place just past
 * the list's edge while the bubble is off screen. Its gradient then stays as it is (nothing to
 * see) and the bubble sends no update on the frames of a scroll: the list mounts rows beyond the
 * screen, and each sent its gradient's place on every frame, to the cost of dropped frames.
 */
const visibleBottom = (bottom: number, bubbleHeight: number, listHeight: number) => {
  'worklet'
  return Math.min(Math.max(bottom, -OFFSCREEN_MARGIN), listHeight + bubbleHeight + OFFSCREEN_MARGIN)
}

interface SliderEntry {
  id: number
  ref: AnimatedRef<Animated.View>
  layout: SharedValue<RowPlace>
  bottomGap: number
  /** The layer's height and offset as last sent: unchanged, nothing is sent. */
  height: number
  translateY: number
}

export interface GradientSlider {
  add: (ref: AnimatedRef<Animated.View>, layout: SharedValue<RowPlace>, bottomGap: number) => number
  remove: (id: number) => void
}

/**
 * The bubble's bottom edge in points from the top of the list, and its gradient layer's height
 * and offset (see `ScreenGradientBackground`).
 */
export const layerGeometry = (layout: RowPlace, bottomGap: number, scrolledY: number, listHeight: number, isInverted: boolean, frame?: GradientWindowFrame) => {
  'worklet'
  const height = listHeight > 0 ? listHeight : 800
  const bottom = !layout
    ? height / 2
    : visibleBottom(isInverted
      ? height + scrolledY - layout.y - bottomGap
      : layout.y + layout.height - bottomGap - scrolledY, layout.height, height)
  return gradientGeometry(height, bottom, frame)
}

/**
 * Slides the gradient of every bubble of a list, in one worklet per frame. Each bubble used to
 * run a worklet of its own on every frame of a scroll, on screen or not: with a few hundred of
 * the user's own messages mounted, a quarter of the frames were dropped scrolling back and forth
 * on Android. Sending every mounted bubble its new offset from one shared style was worse (half
 * the frames): it is the updates sent that cost, so only a bubble whose layer moved gets one,
 * and a bubble off screen is held just past the list's edge (`visibleBottom`) and gets none.
 * `layoutVersion` changes whenever a row is placed or resized, as the scroll does not.
 */
export function useGradientSlider (
  scrolledY: SharedValue<number>,
  listHeight: SharedValue<number>,
  isInverted: boolean,
  layoutVersion: SharedValue<number>,
  windowFrame?: SharedValue<GradientWindowFrame>
): GradientSlider {
  const entries = useSharedValue<SliderEntry[]>([])
  const lastId = useRef(0)
  useAnimatedReaction(
    () => [scrolledY.value, listHeight.value, layoutVersion.value, windowFrame?.value, entries.value],
    () => {
      const scroll = scrolledY.value
      const height = listHeight.value
      const frame = windowFrame?.value
      for (const entry of entries.value) {
        const geometry = layerGeometry(entry.layout.value, entry.bottomGap, scroll, height, isInverted, frame)
        // The height is a layout prop, sent again only when it changed (the list or the window
        // resized): sent with every offset, it had the whole list laid out again on each frame.
        if (geometry.height !== entry.height) {
          entry.height = geometry.height
          entry.translateY = geometry.translateY
          setNativeProps(entry.ref, { height: geometry.height, transform: [{ translateY: geometry.translateY }] })
        } else if (geometry.translateY !== entry.translateY) {
          entry.translateY = geometry.translateY
          setNativeProps(entry.ref, { transform: [{ translateY: geometry.translateY }] })
        }
      }
    }
  )
  return useMemo(() => ({
    add: (ref, layout, bottomGap) => {
      const id = ++lastId.current
      entries.modify(list => {
        'worklet'
        list.push({ id, ref, layout, bottomGap, height: NaN, translateY: NaN })
        return list
      })
      return id
    },
    remove: id => {
      entries.modify(list => {
        'worklet'
        const index = list.findIndex(entry => entry.id === id)
        if (index !== -1)
          list.splice(index, 1)
        return list
      })
    },
  }), [entries])
}
