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

module.exports = { externalURL, isLocalAppURL }
