import { useAppActive } from '../shared/useAppActive'
import { useRingtoneWhile } from './ringtone'

/**
 * The ringing, while `ringing` with the app in front: away, the incoming-call notification rings
 * (system-calls.android.ts), and a call that came in while the app was away rang twice.
 */
export function useRingtone (ringing: boolean) {
  const active = useAppActive()
  return useRingtoneWhile(ringing && active)
}
