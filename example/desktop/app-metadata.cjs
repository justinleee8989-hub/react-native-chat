const fs = require('node:fs/promises')
const path = require('node:path')

/** The chat server's URL as the page uses it, http(s) only: stage.cjs records it so, the shell reads it back so. */
function chatURL (value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error('The chat server must be an http(s) URL')
  return url.href.replace(/\/$/, '')
}

/** A file of the staged web/ directory, as stage.cjs records it: a plain relative path, nothing above it. */
function webFile (value) {
  if (typeof value !== 'string' || !/^web(?:\/[\w.-]+)+$/.test(value) || value.split('/').some(part => part === '..' || part === '.'))
    return undefined
  return value
}

/**
 * What stage.cjs recorded in the app's package.json, read once when the shell starts:
 * - connect (ximConnect): the servers the page may reach (csp.cjs). Without them it reaches none
 *   rather than every server.
 * - chat (ximChat): the only place the key vault sends group-key copies. None means it sends none.
 * - vault (ximVault): the key vault's code and wasm (e2ee/vault-process.mjs). None means no vault.
 * Says why the server list is missing, never what the file holds.
 */
async function readAppMetadata (directory, log = console) {
  let metadata
  try {
    metadata = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'))
  } catch (error) {
    log.warn(`xim: package.json ${error instanceof SyntaxError ? 'is not valid JSON' : `could not be read (${error.code ?? 'error'})`}; the page can reach no server`)
    return { connect: [] }
  }
  const connect = Array.isArray(metadata?.ximConnect) ? metadata.ximConnect : []
  if (!Array.isArray(metadata?.ximConnect))
    log.warn('xim: package.json has no ximConnect list (stage.cjs); the page can reach no server')
  let chat
  try {
    chat = chatURL(metadata?.ximChat)
  } catch {}
  const module = webFile(metadata?.ximVault?.module)
  const wasm = webFile(metadata?.ximVault?.wasm)
  return { connect, chat, vault: module && wasm ? { module, wasm } : undefined }
}

module.exports = { chatURL, readAppMetadata }
