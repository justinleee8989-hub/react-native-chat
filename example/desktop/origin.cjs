function isLocalAppURL (value) {
  try {
    const url = new URL(value)
    return url.protocol === 'app:' && url.hostname === 'xim' && !url.port && !url.username && !url.password
  } catch {
    return false
  }
}

function externalURL (value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

/** An IPC call from the app's own page: the trusted window's main frame, showing the local app. */
function isTrustedAppFrame (sender, frame, isTrustedWebContents) {
  return !!sender && !sender.isDestroyed() && isTrustedWebContents(sender)
    && !!frame && frame === sender.mainFrame && isLocalAppURL(frame.url)
}

module.exports = { externalURL, isLocalAppURL, isTrustedAppFrame }
