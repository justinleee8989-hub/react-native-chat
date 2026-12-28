const { execFile } = require('node:child_process')
const { randomUUID } = require('node:crypto')

/**
 * The com.apple.quarantine value a browser gives a download (flags;hex time;agent;event id), so
 * Gatekeeper checks the file like any download when it is started from Finder.
 */
function quarantineValue (now = Date.now(), id = randomUUID()) {
  return `0081;${Math.floor(now / 1000).toString(16)};XIM;${id.toUpperCase()}`
}

/**
 * Marks a file the shell wrote as downloaded on macOS; elsewhere it does nothing (Windows gets its
 * Zone.Identifier when the file is opened, file-open-ipc.cjs). It must run while the file is still
 * writable. A failure is logged and the file is still offered: it is shown in Finder at most.
 */
function quarantine (file, { platform = process.platform, run = execFile, log = console } = {}) {
  if (platform !== 'darwin')
    return Promise.resolve(false)
  return new Promise(resolve => {
    run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', quarantineValue(), file], { timeout: 5000 }, error => {
      if (error)
        log.warn('xim: could not mark a received file as downloaded:', error.code ?? error.message)
      resolve(!error)
    })
  })
}

module.exports = { quarantine, quarantineValue }
