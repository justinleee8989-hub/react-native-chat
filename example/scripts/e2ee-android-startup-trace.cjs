const phases = new Set(['home-data-layout', 'startup-cover-hidden-commit', 'native-splash-hide-requested',
  'home-data-invalidated', 'chat-press', 'chat-route-commit', 'chat-layout', 'chat-transition-end', 'press-before-ready', 'press-superseded'])
const invalidating = new Set(['home-data-invalidated', 'press-before-ready', 'press-superseded'])
const integer = value => Number.isSafeInteger(value) && value >= 0
const sameKeys = (value, keys) => Object.keys(value).sort().join(',') === [...keys].sort().join(',')

// This reads only fixed diagnostic records. Unrelated logcat content, including
// other diagnostics that may contain personal data, never enters the result.
function parseStartupTrace (text, processID) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 1024 * 1024 || !integer(processID) || processID === 0)
    throw new Error('Invalid Android startup trace')
  const records = []
  const seen = new Set()
  let pending
  let lastJS = -1
  let lastNative = -1
  let startedAt
  let debuggable
  const invalid = () => { throw new Error('Invalid Android startup trace') }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*\[(IMStartup|IMStartupClock)\]\s+(.*)$/.exec(line)
    if (!match)
      continue
    let value
    try { value = JSON.parse(match[2]) } catch { invalid() }
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.schema !== 1 || !phases.has(value.phase))
      invalid()
    if (match[1] === 'IMStartup') {
      if (pending || seen.has(value.phase) || !sameKeys(value, ['schema', 'clock', 'phase', 'atMs'])
        || value.clock !== 'js-monotonic' || typeof value.atMs !== 'number' || !Number.isFinite(value.atMs)
        || value.atMs < 0 || value.atMs < lastJS)
        invalid()
      pending = value
      lastJS = value.atMs
      seen.add(value.phase)
      continue
    }
    if (!pending || value.phase !== pending.phase || value.jsAtMs !== pending.atMs)
      invalid()
    if (value.status === 'unavailable') {
      if (!sameKeys(value, ['schema', 'phase', 'jsAtMs', 'status']))
        invalid()
    } else if (value.status === 'observed') {
      if (!sameKeys(value, ['schema', 'phase', 'jsAtMs', 'status', 'clock', 'processID', 'processStartedAtMs', 'sampledAtMs', 'debuggable'])
        || value.clock !== 'android-elapsed-realtime' || value.processID !== processID
        || !integer(value.processStartedAtMs) || !integer(value.sampledAtMs)
        || value.sampledAtMs < value.processStartedAtMs || value.sampledAtMs < lastNative
        || typeof value.debuggable !== 'boolean'
        || (startedAt !== undefined && value.processStartedAtMs !== startedAt)
        || (debuggable !== undefined && value.debuggable !== debuggable))
        invalid()
      startedAt = value.processStartedAtMs
      debuggable = value.debuggable
      lastNative = value.sampledAtMs
    } else {
      invalid()
    }
    records.push({ milestone: pending, native: value })
    pending = undefined
  }
  if (pending || records.length === 0)
    invalid()
  return {
    records,
    nativeClockAvailable: records.every(record => record.native.status === 'observed'),
    invalidated: records.some(record => invalidating.has(record.milestone.phase)),
  }
}

module.exports = { parseStartupTrace }
