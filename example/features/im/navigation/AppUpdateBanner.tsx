import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAppLock } from '../application/app-lock'
import { applyUpdate, usePendingUpdate } from '../application/app-update'
import { deferUpdate } from '../application/update-notice'
import type { PendingUpdate } from '../domain/app-update'
import { useT } from '../i18n'
import { useProductLayout } from '../ui/preferences'
import { ProductPressable as Pressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'
import { TopLayer } from '../ui/TopLayer'

/**
 * A new version is ready. On a phone: an urgent update is downloaded (updates normally wait for
 * the next cold start). In the desktop app: a new build is downloaded. In a browser tab: the
 * host serves a newer web build. The person picks when to restart or reload (a call or a message
 * being written would be lost). "Later" hides it until the next launch, which applies the update
 * anyway (on the desktop, quitting installs it; a tab loads the new build when opened again);
 * until then 我的 → About can apply it, and a dot on 我的 points there.
 */
export default function AppUpdateBanner () {
  const pending = usePendingUpdate()
  const lock = useAppLock()
  const [later, setLater] = useState(false)
  if (!pending || later || lock.locked)
    return null
  return (
    <TopLayer>
      <Banner
        kind={pending}
        onLater={() => {
          setLater(true)
          deferUpdate()
        }}
      />
    </TopLayer>
  )
}

function Banner ({ kind, onLater }: { kind: NonNullable<PendingUpdate>, onLater: () => void }) {
  const tr = useT()
  const t = useProductTheme()
  const insets = useSafeAreaInsets()
  const { desktop } = useProductLayout()
  const [restarting, setRestarting] = useState(false)
  return (
    <View pointerEvents='box-none' style={[styles.layer, { top: insets.top + 6, alignItems: desktop ? 'flex-end' : 'stretch' }]}>
      <Animated.View
        accessibilityRole='alert'
        entering={FadeInUp.duration(220)}
        exiting={FadeOutUp.duration(180)}
        style={[styles.card, { width: desktop ? 360 : undefined, backgroundColor: t.surface, boxShadow: t.shadow, borderColor: t.line }]}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>{tr('appUpdate.title')}</Text>
          <Text style={{ color: t.text2, fontSize: 14, lineHeight: 19, marginTop: 1 }}>{tr(kind === 'reload' ? 'appUpdate.reloadBody' : 'appUpdate.body')}</Text>
        </View>
        <Pressable accessibilityRole='button' onPress={onLater} style={styles.button}>
          <Text style={{ color: t.text2, fontSize: 15 }}>{tr('appUpdate.later')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole='button'
          disabled={restarting}
          onPress={() => {
            setRestarting(true)
            // Fails only if the update is gone meanwhile; then the next launch decides.
            void Promise.resolve().then(applyUpdate).catch(() => setRestarting(false))
          }}
          style={[styles.button, styles.primary, { backgroundColor: t.accent, opacity: restarting ? 0.6 : 1 }]}
        >
          <Text style={{ color: t.onAccent, fontSize: 15, fontWeight: '600' }}>{tr(kind === 'reload' ? 'appUpdate.reload' : 'appUpdate.update')}</Text>
        </Pressable>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: 8, right: 8, zIndex: 900, elevation: 900 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  button: { minHeight: 36, paddingHorizontal: 12, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  primary: { paddingHorizontal: 16 },
})
