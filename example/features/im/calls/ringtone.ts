import { useCallback, useEffect, useRef } from 'react'
import { playSound, stopSound } from '../shared/sound'

/** The ringtone, while `audible`; the function returned starts it again (the web's autoplay rules). */
export function useRingtoneWhile (audible: boolean) {
  const on = useRef(false)
  useEffect(() => {
    if (!audible)
      return
    on.current = true
    playSound('ringtone', true)
    return () => {
      on.current = false
      stopSound('ringtone')
    }
  }, [audible])
  return useCallback(() => {
    if (on.current)
      playSound('ringtone', true)
  }, [])
}
