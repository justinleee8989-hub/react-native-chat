// Web has no Android process clock. Never substitute wall time or JS uptime.
export function readStartupClock (): unknown {
  return null
}
