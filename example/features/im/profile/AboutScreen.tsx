import React, { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { type Href, useRouter } from 'expo-router'
import { applyUpdate, checkForUpdate, runningCode, usePendingUpdate, useUpdateStatus } from '../application/app-update'
import { markUpdateSeen, useUpdateDeferred } from '../application/update-notice'
import { AuthMascot } from '../auth/AuthForm/Mascot'
import { useT } from '../i18n'
import { appName, appVersion } from '../shared/app-info'
import { ProductCard, ProductRow } from '../ui/primitives'
import { ProductInset, ProductPage } from '../ui/ProductPage'
import { ProductPressable as Pressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'


/** 我的 → 关于: the version, 检查更新, and the agreements. */
export default function AboutScreen () {
  const tr = useT()
  const t = useProductTheme()
  const router = useRouter()
  // 热更新: which JavaScript runs, so support can tell an updated app from the store build.
  const code = runningCode()
  // The update the dot on 我的 points to is here: no dot while this page is open, also for an
  // update put off while it already was (the desktop keeps it open beside the chats).
  const deferred = useUpdateDeferred()
  useEffect(() => {
    if (deferred)
      markUpdateSeen()
  }, [deferred])
  return (
    <ProductPage title={tr('about.title', { name: appName })} backHref='/(tabs)/me' busy={false} error=''>
      <View style={styles.head}>
        {/* The same mark as on the sign-in page. */}
        <AuthMascot style={styles.logo} />
        <Text style={{ color: t.text, fontSize: 20, fontWeight: '600', marginTop: 14 }}>{appName}</Text>
        {!!appVersion && <Text style={{ color: t.text2, fontSize: 14, marginTop: 4 }}>{tr('about.version', { version: appVersion })}</Text>}
        {code && (
          <Text selectable style={{ color: t.text3, fontSize: 12, marginTop: 4 }}>
            {code.updateID ? tr('about.update', { id: code.updateID.slice(0, 8) }) : tr('about.embedded')}
          </Text>
        )}
      </View>
      <ProductInset>
        <ProductCard>
          <UpdateRow />
          <ProductRow title={tr('about.terms')} onPress={() => router.push('/legal/terms' as Href)} />
          <ProductRow title={tr('about.privacy')} onPress={() => router.push('/legal/privacy' as Href)} />
        </ProductCard>
      </ProductInset>
    </ProductPage>
  )
}

/**
 * 检查更新: a downloaded update (an urgent one put off with "Later", or one that would wait for
 * the next launch) can be applied now; otherwise the person can check by hand. Hidden where the
 * app cannot update itself.
 */
function UpdateRow () {
  const tr = useT()
  const t = useProductTheme()
  const status = useUpdateStatus()
  // A browser tab reloads; the app restarts into the update.
  const reload = usePendingUpdate() === 'reload'
  const [applying, setApplying] = useState(false)
  const [applyFailed, setApplyFailed] = useState(false)
  if (!status)
    return null
  if (status === 'ready')
    return (
      <ProductRow
        title={tr('about.updateReady')}
        subtitle={applyFailed ? tr('about.updateFailed') : undefined}
        chevron={false}
        trailing={(
          <Pressable
            accessibilityRole='button'
            disabled={applying}
            onPress={() => {
              setApplying(true)
              setApplyFailed(false)
              // Fails only if the update is gone meanwhile; then the next launch decides.
              void Promise.resolve().then(applyUpdate).catch(() => {
                setApplying(false)
                setApplyFailed(true)
              })
            }}
            style={[styles.apply, { backgroundColor: t.accent, opacity: applying ? 0.6 : 1 }]}
          >
            <Text style={{ color: t.onAccent, fontSize: 15, fontWeight: '600' }}>{tr(reload ? 'appUpdate.reload' : 'appUpdate.update')}</Text>
          </Pressable>
        )}
      />
    )
  const busy = status === 'checking' || status === 'downloading'
  return (
    <ProductRow
      title={tr(status === 'checking' ? 'about.checking' : status === 'downloading' ? 'about.downloading' : 'about.checkUpdate')}
      subtitle={status === 'latest' ? tr('about.latest') : status === 'failed' ? tr('about.checkFailed') : undefined}
      chevron={false}
      trailing={busy ? <ActivityIndicator size='small' color={t.text3} /> : undefined}
      onPress={busy ? undefined : () => void checkForUpdate()}
    />
  )
}

const styles = StyleSheet.create({
  apply: { minHeight: 32, paddingHorizontal: 16, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  head: { alignItems: 'center', paddingTop: 36, paddingBottom: 28 },
  logo: { marginBottom: 0 },
})
