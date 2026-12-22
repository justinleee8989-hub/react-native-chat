import { useCallback, useEffect, useRef } from 'react'
import { BackHandler, Platform } from 'react-native'
import { useFocusEffect } from 'expo-router'

/**
 * While `enabled`, Android's back key runs `onBack` in place of leaving the page: it closes what is
 * open on the page first (a panel, a recording), as the key closes the keyboard. Only while the page
 * is in front: a page opened over it takes the key. Elsewhere it does nothing.
 */
export function useAndroidBack (enabled: boolean, onBack: () => void) {
  // The latest `onBack`, without registering the key again on every render.
  const latest = useRef(onBack)
  useEffect(() => {
    latest.current = onBack
  })
  useFocusEffect(useCallback(() => {
    if (!enabled || Platform.OS !== 'android')
      return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current()
      return true
    })
    return () => subscription.remove()
  }, [enabled]))
}
