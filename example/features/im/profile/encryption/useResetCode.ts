import { useMemo, useState } from 'react'
import { createAccountService, emailVerificationEnabled as emailEnabled, isValidEmail } from '../../auth/account-api'
import { platformID } from '../../config'
import { useResendCooldown } from '../../shared/useResendCooldown'

/**
 * What a reset of the account's keys asks for: the account's email and a code sent to it. The
 * settings page and the sign-in's approval step each lay it out in their own controls, and each
 * runs `send` in its own task, so a failure is said where that page says failures.
 */
export function useResetCode (baseURL: string) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const { cooldown, start: startCooldown } = useResendCooldown()
  const service = useMemo(() => createAccountService(baseURL, platformID, emailEnabled), [baseURL])
  const validEmail = isValidEmail(email)
  const send = async (current: () => boolean) => {
    await service.sendCode(email.trim(), 'encryptionReset', '')
    if (current()) {
      setSent(true)
      startCooldown()
    }
  }
  return {
    email,
    setEmail,
    code,
    setCode,
    sent,
    cooldown,
    validEmail,
    emailEnabled,
    /** Can be sent now: an email to send to, and no recent send still cooling down. */
    canSend: emailEnabled && validEmail && cooldown === 0,
    canReset: validEmail && !!code.trim(),
    send,
  }
}
