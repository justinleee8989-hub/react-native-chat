import { useEffect, useState } from 'react'

/** Seconds left before another verification code may be requested; `start` begins the wait. */
export function useResendCooldown (seconds = 60) {
  const [cooldown, setCooldown] = useState(0)
  useEffect(() => {
    if (!cooldown)
      return
    const timer = setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])
  return { cooldown, start: () => setCooldown(seconds) }
}
