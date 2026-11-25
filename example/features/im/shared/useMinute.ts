import { useEffect, useState } from 'react'

/** The time now, moved on once a minute while `active`. */
export function useMinute (active = true) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active)
      return
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [active])
  return now
}
