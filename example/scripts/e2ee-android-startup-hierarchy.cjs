const ids = { list: 'xim-startup-list', row: 'xim-startup-first-chat', chat: 'xim-startup-chat' }
const selected = new Set(Object.values(ids))

function bounds (value) {
  const match = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(value ?? '')
  if (!match) throw new Error('Invalid startup UI bounds')
  const result = match.slice(1).map(Number)
  if (result.some(number => !Number.isSafeInteger(number) || number > 16384)
    || result[2] <= result[0] || result[3] <= result[1])
    throw new Error('Invalid startup UI bounds')
  return result
}

// A bounded recognizer for UiAutomator's hierarchy/node serialization, not an
// XML engine. It never resolves entities or emits labels, texts or user IDs.
function parseStartupHierarchy (raw, packageName) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(raw))
    throw new Error('Invalid startup UI hierarchy')
  const start = raw.indexOf('<hierarchy')
  const end = raw.indexOf('</hierarchy>', start)
  if (start < 0 || end < 0 || raw.indexOf('<hierarchy', start + 1) >= 0)
    throw new Error('Invalid startup UI hierarchy')
  const xml = raw.slice(start, end + '</hierarchy>'.length)
  const stack = []
  const found = new Map()
  let position = 0
  let root = false
  const invalid = () => { throw new Error('Invalid startup UI hierarchy') }
  while (position < xml.length) {
    if (/\s/.test(xml[position])) { position++; continue }
    if (xml[position] !== '<') invalid()
    let quote
    let stop = position + 1
    for (; stop < xml.length; stop++) {
      const char = xml[stop]
      if (quote) { if (char === quote) quote = undefined }
      else if (char === '"' || char === "'") quote = char
      else if (char === '>') break
      else if (char === '<') invalid()
    }
    if (stop === xml.length || quote) invalid()
    const token = xml.slice(position + 1, stop)
    position = stop + 1
    const closing = /^\/(hierarchy|node)\s*$/.exec(token)
    if (closing) {
      if (stack.pop()?.tag !== closing[1]) invalid()
      continue
    }
    const open = /^(hierarchy|node)(?=\s|\/|$)([\s\S]*?)\/?$/.exec(token)
    if (!open) invalid()
    const tag = open[1]
    const selfClosing = token.endsWith('/')
    if ((tag === 'hierarchy' && (root || stack.length || selfClosing)) || (tag === 'node' && !stack.length)) invalid()
    if (tag === 'hierarchy') root = true
    const attributes = Object.create(null)
    const body = open[2]
    const attr = /\s+([a-zA-Z_][\w:.-]*)=(['"])([\s\S]*?)\2/gy
    let offset = 0
    while (offset < body.length) {
      if (!body.slice(offset).trim()) break
      attr.lastIndex = offset
      const match = attr.exec(body)
      if (!match || Object.hasOwn(attributes, match[1])) invalid()
      attributes[match[1]] = match[3]
      offset = attr.lastIndex
    }
    const id = attributes['resource-id']
    if (selected.has(id)) {
      if (found.has(id) || attributes.package !== packageName || attributes.enabled !== 'true'
        || attributes['visible-to-user'] === 'false') invalid()
      found.set(id, { bounds: bounds(attributes.bounds), clickable: attributes.clickable === 'true',
        insideList: stack.some(parent => parent.id === ids.list) })
    }
    if (!selfClosing) stack.push({ tag, id })
  }
  if (!root || stack.length) invalid()
  return { list: found.get(ids.list), row: found.get(ids.row), chat: found.get(ids.chat) }
}

function startupTapPoint (hierarchy) {
  if (hierarchy.chat || !hierarchy.list || !hierarchy.row) return undefined
  const { row, list } = hierarchy
  if (!row.insideList || !row.clickable) throw new Error('Startup row is not actionable')
  const x = Math.floor((row.bounds[0] + row.bounds[2]) / 2)
  const y = Math.floor((row.bounds[1] + row.bounds[3]) / 2)
  if (x < list.bounds[0] || x >= list.bounds[2] || y < list.bounds[1] || y >= list.bounds[3])
    throw new Error('Startup row is outside the visible list')
  return { x, y }
}

module.exports = { parseStartupHierarchy, startupTapPoint }
