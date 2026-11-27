import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useAppLock } from '../application/app-lock'
import { openUpgrade, skipUpgrade, useUpgradePrompt } from '../application/app-version'
import { useT } from '../i18n'
import { ProductButton, ProductModal } from '../ui/primitives'
import { useProductTheme } from '../ui/theme'

/**
 * 整包升级: a newer build is out. Optional: the person can put it off ("Not now" hides that
 * version for good). Required: the dialog cannot be closed, and the app stays behind it until the
 * new build is installed. "Update" opens the App Store page or the APK download.
 */
export default function AppUpgradePrompt () {
  const prompt = useUpgradePrompt()
  const lock = useAppLock()
  const tr = useT()
  const t = useProductTheme()
  const [failed, setFailed] = useState(false)
  // An optional one waits until the app is unlocked; a required one shows regardless (it says nothing private).
  if (prompt.kind === 'none' || (prompt.kind === 'optional' && lock.locked))
    return null
  const forced = prompt.kind === 'forced'
  return (
    <ProductModal onRequestClose={forced ? () => {} : skipUpgrade}>
      <View style={[styles.scrim, { backgroundColor: t.scrim }]}>
        <View accessibilityRole='alert' style={[styles.card, { backgroundColor: t.surface, borderColor: t.line }]}>
          <Text style={{ color: t.text, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>
            {tr('appVersion.title', { version: prompt.version })}
          </Text>
          <Text style={{ color: t.text2, fontSize: 14, lineHeight: 20, marginTop: 8, textAlign: 'center' }}>
            {tr(forced ? 'appVersion.forcedBody' : 'appVersion.body')}
          </Text>
          {!!prompt.text && (
            <ScrollView style={styles.notes}>
              <Text selectable style={{ color: t.text2, fontSize: 14, lineHeight: 20 }}>{prompt.text}</Text>
            </ScrollView>
          )}
          {failed && <Text style={{ color: t.danger, fontSize: 13, marginTop: 10, textAlign: 'center' }}>{tr('appVersion.openFailed')}</Text>}
          <View style={styles.buttons}>
            <ProductButton
              title={tr('appVersion.update')}
              onPress={() => {
                setFailed(false)
                void openUpgrade().then(ok => setFailed(!ok))
              }}
            />
            {!forced && <ProductButton title={tr('appVersion.later')} variant='plain' onPress={skipUpgrade} />}
          </View>
        </View>
      </View>
    </ProductModal>
  )
}

const styles = StyleSheet.create({
  scrim: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 360, borderRadius: 18, padding: 20, borderWidth: StyleSheet.hairlineWidth },
  notes: { maxHeight: 180, marginTop: 12 },
  buttons: { marginTop: 18, gap: 8 },
})
