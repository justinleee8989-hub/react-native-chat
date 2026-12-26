const { execFile } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const path = require('node:path')

/**
 * The received files 打开 hands to their default app: pictures, video, audio and documents that
 * the system opens in a viewer or an editor. Anything else (programs, scripts, installers, disk
 * images, archives, shortcuts and links such as .app .command .terminal .fileloc .webloc .pkg .dmg
 * .zip, or .exe .lnk .url .ps1 on Windows, and web pages, which a browser would run) is shown in
 * Finder / Explorer instead, so that starting it is the user's own, deliberate act
 * (docs/openim/FRONTEND_SECURITY_REVIEW_2026-12-24.md, 中-3 and 低-8).
 */
const directlyOpened = new Set([
  // Pictures (no svg: a browser opens it and runs its scripts).
  'jpg', 'jpeg', 'png', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'webp', 'avif', 'ico',
  // Video and audio.
  'mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm', '3gp', '3g2', 'mpg', 'mpeg', 'wmv',
  'mp3', 'm4a', 'aac', 'wav', 'aif', 'aiff', 'flac', 'ogg', 'oga', 'opus', 'caf', 'amr', 'wma',
  // Documents (Office files without macros, iWork, OpenDocument, e-books, plain text).
  'pdf', 'txt', 'rtf', 'csv', 'md', 'log', 'epub',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key',
])

/** Whether 打开 starts the file's default app, rather than showing the file in its folder. */
function opensDirectly (fileName) {
  const extension = path.extname(String(fileName)).slice(1).toLowerCase()
  return directlyOpened.has(extension)
}

/**
 * The com.apple.quarantine value a browser gives a download (flags;hex time;agent;event id), so
 * Gatekeeper checks the file like any download when it is started from Finder.
 */
function quarantineValue (now = Date.now(), id = randomUUID()) {
  return `0081;${Math.floor(now / 1000).toString(16)};XIM;${id.toUpperCase()}`
}

/**
 * Marks a file the shell wrote as downloaded (macOS). It must run while the file is still
 * writable. A failure is logged and the file is still offered: it is shown in Finder at most.
 */
function quarantine (file, { run = execFile, log = console } = {}) {
  return new Promise(resolve => {
    run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', quarantineValue(), file], { timeout: 5000 }, error => {
      if (error)
        log.warn('xim: could not mark a received file as downloaded:', error.code ?? error.message)
      resolve(!error)
    })
  })
}

module.exports = { opensDirectly, quarantine, quarantineValue }
