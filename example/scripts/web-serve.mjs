#!/usr/bin/env node
// Serves a web export the way XIM web updates need (reference and local testing):
// index.html and version.json are never cached, /_expo/static/ (hashed names) is cached for
// good, anything else briefly; unknown paths without an extension get index.html (one-page app).
//
//   node scripts/web-serve.mjs <export-dir> [port]

import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.ttf': 'font/ttf',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
}

/** The Cache-Control header for a served path. */
export function cacheControl (path) {
  if (path === '/index.html' || path === '/version.json')
    return 'no-cache'
  if (path.startsWith('/_expo/static/'))
    return 'public, max-age=31536000, immutable'
  return 'public, max-age=3600'
}

export async function serve (dir, port) {
  const root = await realpath(dir)
  const server = createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      if (path.endsWith('/'))
        path += 'index.html'
      let file = resolve(root, '.' + path)
      const inside = relative(root, file)
      if (inside.startsWith('..' + sep) || inside === '..') {
        res.writeHead(404).end()
        return
      }
      let info = await stat(file).catch(() => null)
      if (!info?.isFile() && !extname(path)) {
        path = '/index.html'
        file = join(root, 'index.html')
        info = await stat(file)
      }
      if (!info?.isFile()) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': cacheControl(path) })
      if (req.method === 'HEAD')
        res.end()
      else
        createReadStream(file).pipe(res)
    } catch {
      res.writeHead(500).end()
    }
  })
  await new Promise(done => server.listen(port, '127.0.0.1', done))
  return server
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [dir, port = '8090'] = process.argv.slice(2)
  if (!dir) {
    console.error('usage: node scripts/web-serve.mjs <export-dir> [port]')
    process.exit(2)
  }
  await serve(dir, Number(port))
  console.log(`serving ${resolve(dir)} at http://127.0.0.1:${port}/`)
}
