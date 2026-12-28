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
  // Documents that cannot carry macros: the Office x-formats, iWork, OpenDocument, e-books, plain
  // text. The old binary .doc .xls .ppt can hold VBA macros, so they are shown in Finder / Explorer
  // like the macro formats (.docm .xlsm .pptm and so on).
  'pdf', 'txt', 'rtf', 'csv', 'md', 'log', 'epub',
  'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key',
])

/** Whether 打开 starts the file's default app, rather than showing the file in its folder. */
function opensDirectly (fileName) {
  const extension = path.extname(String(fileName)).slice(1).toLowerCase()
  return directlyOpened.has(extension)
}

module.exports = { opensDirectly }
