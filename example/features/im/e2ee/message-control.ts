export type MessageControl = { type: 'edit', target: string, text: string } | { type: 'revoke', target: string }

export function parseMessageControl (value: unknown): MessageControl | undefined {
  if (!value || typeof value !== 'object' || !('type' in value) || (value.type !== 'edit' && value.type !== 'revoke'))
    return
  if (!('v' in value) || value.v !== 1 || !('target' in value) || typeof value.target !== 'string' || !value.target || value.target.length > 256)
    throw new Error('Invalid encrypted message control')
  if (value.type === 'revoke')
    return { type: 'revoke', target: value.target }
  if (!('text' in value) || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 65536)
    throw new Error('Invalid encrypted edit')
  return { type: 'edit', target: value.target, text: value.text }
}
