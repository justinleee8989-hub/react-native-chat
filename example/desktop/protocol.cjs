const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { framedDocumentPolicy } = require('./csp.cjs')
const { isLocalAppURL } = require('./origin.cjs')

function withinRoot (root, file) {
  const relative = path.relative(root, file)
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

/** The protected media player is framed by the app and carries its own policy in a <meta>. */
const framedDocument = /^xim-e2ee\/v\d+\/media\/player\.html$/

/** `policy` is the app page's Content-Security-Policy (csp.cjs), sent with every HTML document. */
async function createAppProtocol (webDirectory, fetchFile, { policy } = {}) {
  const root = await fs.realpath(webDirectory)
  const index = await fs.realpath(path.join(root, 'index.html'))
  if (!withinRoot(root, index) || !(await fs.stat(index)).isFile())
    throw new Error('The desktop web bundle is unavailable')
  return async request => {
    if (!isLocalAppURL(request.url))
      return new Response(null, { status: 404 })
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
    try {
      const pathname = decodeURIComponent(new URL(request.url).pathname)
      if (pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').some(part => part === '..' || part === '.'))
        return new Response(null, { status: 404 })
      const documentRoute = !path.extname(pathname)
        && ['', 'document', 'iframe'].includes(request.destination ?? '')
      let file = path.resolve(root, '.' + pathname)
      if (!withinRoot(root, file))
        return new Response(null, { status: 404 })
      try {
        file = await fs.realpath(file)
        if (!withinRoot(root, file))
          return new Response(null, { status: 404 })
        if (!(await fs.stat(file)).isFile()) {
          if (!documentRoute)
            return new Response(null, { status: 404 })
          file = index
        }
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')
          throw error
        if (!documentRoute)
          return new Response(null, { status: 404 })
        file = index
      }
      const headers = new Headers()
      const range = request.headers.get('Range')
      if (range)
        headers.set('Range', range)
      const response = await fetchFile(pathToFileURL(file).href, { method: request.method, headers })
      const safeHeaders = new Headers(response.headers)
      safeHeaders.set('X-Content-Type-Options', 'nosniff')
      safeHeaders.set('Referrer-Policy', 'no-referrer')
      safeHeaders.set('Cross-Origin-Opener-Policy', 'same-origin')
      safeHeaders.set('Cross-Origin-Embedder-Policy', 'require-corp')
      safeHeaders.set('Cross-Origin-Resource-Policy', 'same-origin')
      if (policy && path.extname(file) === '.html') {
        const relative = path.relative(root, file).split(path.sep).join('/')
        safeHeaders.set('Content-Security-Policy', framedDocument.test(relative) ? framedDocumentPolicy : policy)
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: safeHeaders })
    } catch {
      return new Response(null, { status: 404 })
    }
  }
}

module.exports = { createAppProtocol }
