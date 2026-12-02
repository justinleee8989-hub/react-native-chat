import type { EncryptionOwner } from '../infrastructure/e2ee/group-keys/session'

const running = new WeakMap<EncryptionOwner, Promise<void>>()

/**
 * A device revocation moves the account to a new encryption key at once. If that stopped
 * before the server took the new key, finish it; one update at a time per session.
 */
export function updateAccountKeys (owner: EncryptionOwner): Promise<void> {
  let pending = running.get(owner)
  if (!pending) {
    pending = owner.actions.resumeRotation().finally(() => running.delete(owner))
    running.set(owner, pending)
  }
  return pending
}
