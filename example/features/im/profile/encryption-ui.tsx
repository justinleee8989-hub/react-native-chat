import React from 'react'
import { Text, View } from 'react-native'
import { Fonts } from '@/constants/theme'
import { useT } from '../i18n'
import { ProductCard, ProductRow } from '../ui/primitives'
import { ProductButton } from '../ui/ProductControls'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductInset } from '../ui/ProductPage'
import { ProductPressable as Pressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'

type Tone = 'ok' | 'off' | 'warn'
type IconName = React.ComponentProps<typeof ProductIcon>['name']

/** The tinted icon tile used by the encryption status card and the choice rows. */
export function EncryptionTile ({ name, tone, size = 40 }: { name: IconName, tone: Tone | 'accent' | 'gray', size?: number }) {
  const t = useProductTheme()
  const tint = {
    ok: { color: t.ok, background: `${t.ok}1F` },
    off: { color: t.danger, background: t.dangerWeak },
    warn: { color: '#C27803', background: 'rgba(245,166,35,.16)' },
    accent: { color: t.accent, background: t.accentWeak },
    gray: { color: t.text, background: t.surface2 },
  }[tone]
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        backgroundColor: tint.background,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <ProductIcon name={name} size={size * 0.55} color={tint.color} />
    </View>
  )
}

/** The card at the top of 设备与恢复码: whether this device is confirmed to send and read messages. */
export function EncryptionStatusCard ({ tone, title, subtitle, action }: {
  tone: Tone
  title: string
  subtitle?: string
  action?: { title: string, onPress: () => void, disabled?: boolean }
}) {
  const t = useProductTheme()
  return (
    <ProductInset>
      <View
        accessibilityRole='summary'
        style={{
          marginTop: 8,
          backgroundColor: t.surface,
          borderRadius: 16,
          padding: 16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
        }}
      >
        <EncryptionTile name={tone === 'ok' ? 'shieldCheck' : 'shieldAlert'} tone={tone} size={48} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: t.text, fontSize: 18, lineHeight: 24, fontWeight: '600' }}>{title}</Text>
          {!!subtitle && <Text style={{ color: t.text2, fontSize: 13, lineHeight: 18, marginTop: 2 }}>{subtitle}</Text>}
        </View>
        {action && <ProductButton compact title={action.title} disabled={action.disabled} onPress={action.onPress} />}
      </View>
    </ProductInset>
  )
}

/** A setup choice: a tinted icon, a title and one line of explanation. */
export function EncryptionChoice ({ icon, title, subtitle, onPress, disabled }: {
  icon: IconName
  title: string
  subtitle: string
  onPress: () => void
  disabled?: boolean
}) {
  return (
    <ProductRow
      leading={<EncryptionTile name={icon} tone='accent' />}
      title={title}
      subtitle={subtitle}
      onPress={disabled ? undefined : onPress}
      chevron
    />
  )
}

/** Splits a recovery code into short groups so it is easy to copy by hand. */
export function recoveryCodeGroups (code: string) {
  const parts = code.trim().split(/[\s-]+/).filter(Boolean)
  if (parts.length > 1)
    return parts
  return code.trim().match(/.{1,4}/g) ?? []
}

/**
 * The recovery code in a grid of groups. The whole code stays one selectable text for screen
 * readers and copying.
 */
export function RecoveryCodeBox ({ code }: { code: string }) {
  const t = useProductTheme()
  const groups = recoveryCodeGroups(code)
  return (
    <View style={{ backgroundColor: t.surface, borderRadius: 16, padding: 16 }}>
      <View accessible={false} importantForAccessibility='no-hide-descendants' style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {groups.map((group, index) => (
          <View key={index} style={{ minWidth: 64, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: t.surface2, alignItems: 'center' }}>
            <Text style={{ color: t.text, fontSize: 17, lineHeight: 22, fontWeight: '600', fontFamily: Fonts.mono, letterSpacing: 1 }}>{group}</Text>
          </View>
        ))}
      </View>
      <Text selectable style={{ color: t.text2, fontSize: 12, lineHeight: 17, marginTop: 12 }}>{code}</Text>
    </View>
  )
}

/** `RecoveryCodeBox` with the page's side margins. */
export function RecoveryCodeView ({ code }: { code: string }) {
  return <ProductInset><RecoveryCodeBox code={code} /></ProductInset>
}

/** 我已保存: the confirm button below stays disabled until this is ticked. */
export function SavedCheck ({ checked, onChange, disabled }: { checked: boolean, onChange: (value: boolean) => void, disabled?: boolean }) {
  const tr = useT()
  const t = useProductTheme()
  return (
    <Pressable
      accessibilityRole='checkbox'
      accessibilityLabel={tr('e2ee.codeSavedCheck')}
      accessibilityState={{ checked, disabled }}
      aria-checked={checked}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 32, paddingVertical: 14 }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 6,
          borderWidth: checked ? 0 : 1.5,
          borderColor: t.text3,
          backgroundColor: checked ? t.accent : undefined,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked && <ProductIcon name='check' size={16} color={t.onAccent} />}
      </View>
      <Text style={{ flex: 1, color: t.text, fontSize: 15, lineHeight: 21 }}>{tr('e2ee.codeSavedCheck')}</Text>
    </Pressable>
  )
}

/** The icon and name for a device platform as the device directory records it. */
export function devicePlatform (platform: string | undefined, tr: ReturnType<typeof useT>): { icon: IconName, name: string } {
  switch ((platform ?? '').toLowerCase()) {
    case 'ios':
      return { icon: 'device', name: tr('platform.ios') }
    case 'android':
      return { icon: 'device', name: tr('platform.android') }
    case 'web':
      return { icon: 'globe', name: tr('platform.web') }
    case 'macos':
      return { icon: 'desktop', name: tr('platform.macos') }
    default:
      return { icon: 'device', name: platform || tr('e2ee.unknownPlatform') }
  }
}

/** A device ID short enough to tell devices apart, without the directory's `xd_` prefix. */
export function shortDeviceID (deviceID: string) {
  return deviceID.replace(/^xd_/, '').slice(0, 8)
}

/** One device in 已确认的设备: platform icon, name, 本机 badge, and a compact revoke button. */
export function EncryptionDeviceRow ({ platform, deviceID, current, revoked, onRevoke, disabled }: {
  platform?: string
  deviceID: string
  current: boolean
  revoked: boolean
  onRevoke?: () => void
  disabled?: boolean
}) {
  const tr = useT()
  const t = useProductTheme()
  const { icon, name } = devicePlatform(platform, tr)
  return (
    <ProductRow
      separatorInset={68}
      leading={(
        <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: t.surface2, alignItems: 'center', justifyContent: 'center' }}>
          <ProductIcon name={icon} size={20} color={revoked ? t.text2 : t.text} />
        </View>
      )}
      title={name}
      subtitle={revoked ? `${tr('e2ee.revokedDevice')} · ${shortDeviceID(deviceID)}` : shortDeviceID(deviceID)}
      trailing={current
        ? (
          <Text style={{ fontSize: 12, fontWeight: '600', color: t.ok, backgroundColor: `${t.ok}1F`, borderRadius: 6, overflow: 'hidden', paddingHorizontal: 6, paddingVertical: 2 }}>
            {tr('e2ee.currentDevice')}
          </Text>
        )
        : !revoked && onRevoke && (
          <ProductButton compact variant='gray' title={tr('e2ee.revokeDevice')} disabled={disabled} onPress={onRevoke} />
        )}
    />
  )
}

/** Revoked devices, folded into one row: they only matter when someone looks for them. */
export function RevokedDevices ({ devices, currentID }: { devices: { deviceID: string, platform?: string }[], currentID: string }) {
  const tr = useT()
  const [open, setOpen] = React.useState(false)
  if (!devices.length)
    return null
  return (
    <>
      <View style={{ height: 12 }} />
      <ProductInset>
        <ProductCard>
          <ProductRow
            title={tr('e2ee.revokedCount', { count: devices.length })}
            chevron={false}
            onPress={() => setOpen(value => !value)}
            trailing={<EncryptionExpand open={open} />}
          />
          {open && devices.map(device => (
            <EncryptionDeviceRow key={device.deviceID} platform={device.platform} deviceID={device.deviceID} current={device.deviceID === currentID} revoked />
          ))}
        </ProductCard>
      </ProductInset>
    </>
  )
}

/** The trailing arrow of a row that opens a section in place. */
export function EncryptionExpand ({ open }: { open: boolean }) {
  const t = useProductTheme()
  return <ProductIcon name={open ? 'up' : 'down'} size={18} color={t.text3} />
}

/** A warning banner, e.g. 需要更新密钥 after a device was revoked. */
export function EncryptionNotice ({ children, action }: React.PropsWithChildren<{ action?: { title: string, onPress: () => void, disabled?: boolean } }>) {
  const t = useProductTheme()
  return (
    <ProductInset>
      <View accessibilityRole='alert' style={{ marginTop: 12, padding: 14, borderRadius: 16, backgroundColor: 'rgba(245,166,35,.14)', flexDirection: 'row', gap: 10 }}>
        <ProductIcon name='shieldAlert' size={18} color='#A15C00' />
        <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
          <Text style={{ color: t.text, fontSize: 13, lineHeight: 19 }}>{children}</Text>
          {action && <ProductButton compact variant='gray' title={action.title} disabled={action.disabled} onPress={action.onPress} />}
        </View>
      </View>
    </ProductInset>
  )
}
