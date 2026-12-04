import React, { useCallback, useEffect, useState } from 'react'
import { ProductHint } from '../../groups/group-ui'
import { useT } from '../../i18n'
import type { EncryptionDevice, EncryptionOwner } from '../../infrastructure/e2ee/group-keys/session'
import { Confirm } from '../../shared/shared'
import { useTask } from '../../shared/useTask'
import { ProductCard, ProductRow } from '../../ui/primitives'
import { ProductInset, ProductSection } from '../../ui/ProductPage'
import { updateAccountKeys } from '../account-keys'
import { devicePlatform, EncryptionChoice, EncryptionDeviceRow, RevokedDevices, shortDeviceID } from '../encryption-ui'

type Owner = EncryptionOwner
/** Revoking a device also moves the account to a new encryption key at once (group-key design). */
export default function Devices ({ owner, deviceID, disabled, onPair }: { owner: Owner, deviceID: string, disabled: boolean, onPair?: () => void }) {
  const tr = useT()
  const { run, busy, error } = useTask()
  const [devices, setDevices] = useState<EncryptionDevice[]>()
  const [target, setTarget] = useState('')
  const refresh = useCallback(() => {
    void run(async current => {
      // A revocation that stopped half way finishes first.
      await updateAccountKeys(owner).catch(() => undefined)
      const value = await owner.actions.devices()
      if (current())
        setDevices(value.devices)
    }, { quiet: true })
  }, [owner, run])
  useEffect(refresh, [refresh])
  const revoke = () => {
    const id = target
    if (!id || id === deviceID || disabled)
      return
    void run(async current => {
      await owner.actions.revoke(id)
      const value = await owner.actions.devices()
      if (current()) {
        setTarget('')
        setDevices(value.devices)
      }
    })
  }
  const active = devices?.filter(device => device.status === 1) ?? []
  const revoked = devices?.filter(device => device.status !== 1) ?? []
  return (
    <>
      <ProductSection>{devices ? tr('e2ee.activeDevices', { count: active.length }) : tr('e2ee.devices')}</ProductSection>
      <ProductInset>
        <ProductCard>
          {active.map(device => (
            <EncryptionDeviceRow
              key={device.deviceID}
              platform={device.platform || undefined}
              deviceID={device.deviceID}
              current={device.deviceID === deviceID}
              revoked={false}
              disabled={busy || disabled}
              onRevoke={() => setTarget(device.deviceID)}
            />
          ))}
          {onPair && <EncryptionChoice icon='key' title={tr('e2ee.pairNewDevice')} subtitle={tr('e2ee.pairNewDeviceHint')} disabled={disabled} onPress={onPair} />}
          <ProductRow title={tr('e2ee.refreshDevices')} accent onPress={busy || disabled ? undefined : refresh} />
        </ProductCard>
      </ProductInset>
      <RevokedDevices devices={revoked.map(device => ({ deviceID: device.deviceID, platform: device.platform || undefined }))} currentID={deviceID} />
      {!!error && !target && <ProductHint error>{error}</ProductHint>}
      {!!target && (
        <Confirm
          // Named the way the row is, platform and short ID, not the raw directory ID.
          title={tr('e2ee.revokeTitle', { device: devicePlatform(active.find(device => device.deviceID === target)?.platform || undefined, tr).name, id: shortDeviceID(target) })}
          message={tr('e2ee.revokeWarning')}
          confirmLabel={tr('e2ee.revokeDevice')}
          busy={busy || disabled}
          error={error}
          onCancel={() => setTarget('')}
          onConfirm={revoke}
        />
      )}
    </>
  )
}
