// The swipeable row needs Reanimated's native worklets, not there under Jest. This one draws the row,
// and its actions while open; "swipe-open" opens it as a swipe would, and `close` closes it.
import React, { useImperativeHandle, useState } from 'react'
import { Pressable, View } from 'react-native'

type Props = React.PropsWithChildren<{
  ref?: React.Ref<{ close: () => void }>
  enabled?: boolean
  renderRightActions?: () => React.ReactNode
  onSwipeableOpenStartDrag?: () => void
  onSwipeableWillOpen?: () => void
  onSwipeableClose?: () => void
}>

export default function ReanimatedSwipeable ({ ref, enabled = true, children, renderRightActions, onSwipeableOpenStartDrag, onSwipeableWillOpen, onSwipeableClose }: Props) {
  const [open, setOpen] = useState(false)
  useImperativeHandle(ref, () => ({
    close: () => {
      setOpen(false)
      onSwipeableClose?.()
    },
  }))
  return (
    <View>
      {enabled && (
        <Pressable
          testID='swipe-open'
          onPress={() => {
            onSwipeableOpenStartDrag?.()
            onSwipeableWillOpen?.()
            setOpen(true)
          }}
        />
      )}
      {open && renderRightActions?.()}
      {children}
    </View>
  )
}
