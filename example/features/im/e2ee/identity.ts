/** Matches certificate and chat protocol IDs, counting Unicode scalar values. */
export function validEncryptionID (value: unknown): value is string {
  return typeof value === 'string' && /^[^#:\uD800-\uDFFF]{1,128}$/u.test(value)
    && value.trim() === value && !/^\u0085|\u0085$/u.test(value)
}

export function validEncryptionIdentity (value: unknown): value is string {
  if (typeof value !== 'string')
    return false
  const fields = value.split(':')
  return fields.length === 2 && fields.every(validEncryptionID)
}

export function validEncryptionConversation (value: unknown): value is string {
  return validEncryptionID(value) && value.length > 3 && (value.startsWith('si_') || value.startsWith('sg_'))
}
