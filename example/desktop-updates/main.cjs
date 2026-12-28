// Entry for a desktop build with self-update: the shell as it is, plus the updater. The release
// script puts this in place of the shell's main.cjs and the updater files under updates/.
const electron = require('electron')
const { supportedPlatforms } = require('./platforms.cjs')
const { startDesktopShell } = require('./shell.cjs')
const { installUpdates } = require('./updates/updater.cjs')

const { ready } = startDesktopShell(electron)
const { url: feedURL, publisherName } = require('./package.json').ximUpdates ?? {}
void ready.then(() => installUpdates({ electron, updater: require('electron-updater').autoUpdater, feedURL, publisherName, platforms: supportedPlatforms }))
