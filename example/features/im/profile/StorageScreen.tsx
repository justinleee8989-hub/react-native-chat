import React, { useCallback, useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { type CacheKind, type CacheUsage, cacheKinds, cacheUsageSupported, clearCache, readCacheUsage } from '../application/cache-usage'
import { useOpenIM } from '../application/store'
import { ProductHint } from '../groups/group-ui'
import { type MessageKey, useT } from '../i18n'
import { storage } from '../infrastructure/storage/storage'
import { isDesktopApp } from '../shared/desktop-app'
import { showProductToast } from '../shared/ProductToast'
import { rememberedValue } from '../shared/remembered'
import { Confirm } from '../shared/shared'
import { useRememberedLoad } from '../shared/useRemembered'
import { useTask } from '../shared/useTask'
import { ProductButton, ProductCard, ProductRow } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductInset, ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'

const colors: Record<CacheKind, string> = {
  video: '#6E6BF2',
  image: '#0087F2',
  file: '#2FB67C',
  voice: '#F5A623',
  other: '#A3A3AD',
}
const labels: Record<CacheKind, MessageKey> = {
  video: 'storage.video',
  image: 'storage.image',
  file: 'storage.file',
  voice: 'storage.voice',
  other: 'storage.other',
}
export function formatBytes (bytes: number) {
  if (bytes >= 1024 ** 3)
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2)
    return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

// What the page showed last, so that it opens again with the sizes instead of '—', which the
// sizes replaced in the middle of the page sliding in. Saved on the device too, for the first visit
// after a cold start; the sizes read now replace them a moment later.
const remembered = rememberedValue<CacheUsage>({ name: 'storage', storage })

/** 我的 → 数据与存储: the cache by kind, cleared by kind; the chat database is shown, never cleared. */
export default function StorageScreen () {
  const tr = useT()
  const t = useProductTheme()
  const task = useTask()
  const { run } = task
  const { session } = useOpenIM('session')
  const account = session ? `${session.userID}:${session.imToken}` : ''
  const [usage, setUsage] = useState<CacheUsage | undefined>(() => remembered.get(account))
  useRememberedLoad(remembered, account, kept => setUsage(shown => shown ?? kept))
  const [chosen, setChosen] = useState<Set<CacheKind>>(() => new Set(cacheKinds))
  const [confirm, setConfirm] = useState(false)
  const load = useCallback((quiet = false) => run(async current => {
    const result = await readCacheUsage()
    remembered.set(account, result)
    if (current())
      setUsage(result)
  }, { quiet }), [run, account])
  useEffect(() => {
    if (cacheUsageSupported)
      void load(true)
  }, [load])
  if (!cacheUsageSupported)
    return (
      <ProductPage title={tr('storage.title')} backHref='/(tabs)/me' busy={false} error=''>
        <View style={{ height: 12 }} />
        {/* The desktop app has no browser settings to send the user to. */}
        <ProductHint>{tr(isDesktopApp ? 'storage.desktop' : 'storage.web')}</ProductHint>
      </ProductPage>
    )
  const total = usage ? cacheKinds.reduce((sum, kind) => sum + usage.kinds[kind], 0) : 0
  const selected = usage ? [...chosen].reduce((sum, kind) => sum + usage.kinds[kind], 0) : 0
  return (
    <ProductPage title={tr('storage.title')} backHref='/(tabs)/me' {...task} loading={!usage} onRetry={() => {
      void load()
    }}
    >
      <View style={styles.chart}>
        <Donut usage={usage} total={total} />
        <View style={StyleSheet.absoluteFill}>
          <View style={styles.center}>
            <Text style={{ color: t.text, fontSize: 22, fontWeight: '700' }}>{usage ? formatBytes(total) : '—'}</Text>
            <Text style={{ color: t.text2, fontSize: 13, marginTop: 2 }}>{tr('storage.cache')}</Text>
          </View>
        </View>
      </View>
      <Text style={{ color: t.text2, fontSize: 13, textAlign: 'center', marginBottom: 16 }}>
        {usage ? tr('storage.total', { size: formatBytes(total + usage.database) }) : ' '}
      </Text>
      <ProductInset>
        <ProductCard>
          {cacheKinds.map(kind => {
            const on = chosen.has(kind)
            return (
              <ProductRow
                key={kind}
                title={tr(labels[kind])}
                chevron={false}
                leading={
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={[styles.box, { borderColor: on ? t.accent : t.text3, backgroundColor: on ? t.accent : 'transparent' }]}>
                      {on && <ProductIcon name='check' size={14} color={t.onAccent} />}
                    </View>
                    <View style={[styles.swatch, { backgroundColor: colors[kind] }]} />
                  </View>
                }
                trailing={<Text style={{ color: t.text2, fontSize: 15, fontVariant: ['tabular-nums'] }}>{usage ? formatBytes(usage.kinds[kind]) : ''}</Text>}
                onPress={() => setChosen(set => {
                  const next = new Set(set)
                  if (next.has(kind))
                    next.delete(kind)
                  else
                    next.add(kind)
                  return next
                })}
              />
            )
          })}
        </ProductCard>
      </ProductInset>
      <View style={{ paddingHorizontal: 16, marginTop: 16 }}>
        <ProductButton
          title={tr('storage.clear', { size: formatBytes(selected) })}
          disabled={!usage || !selected || task.busy}
          onPress={() => setConfirm(true)}
        />
      </View>
      <View style={{ height: 24 }} />
      <ProductInset>
        <ProductCard>
          <ProductRow
            title={tr('storage.database')}
            subtitle={tr('storage.databaseHint')}
            trailing={<Text style={{ color: t.text2, fontSize: 15 }}>{usage ? formatBytes(usage.database) : ''}</Text>}
          />
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('storage.hint')}</ProductHint>
      {confirm && (
        <Confirm
          title={tr('storage.clearTitle')}
          message={tr('storage.clearMessage', { size: formatBytes(selected) })}
          confirmLabel={tr('storage.clearConfirm')}
          busy={task.busy}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false)
            void run(async current => {
              const freed = await clearCache([...chosen])
              const result = await readCacheUsage()
              remembered.set(account, result)
              if (current()) {
                setUsage(result)
                showProductToast(tr('storage.cleared', { size: formatBytes(freed) }))
              }
            })
          }}
        />
      )}
    </ProductPage>
  )
}

function Donut ({ usage, total }: { usage?: CacheUsage, total: number }) {
  const t = useProductTheme()
  const size = 176
  const stroke = 22
  const radius = (size - stroke) / 2
  const length = 2 * Math.PI * radius
  let offset = 0
  return (
    <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={size / 2} cy={size / 2} r={radius} stroke={t.surface2} strokeWidth={stroke} fill='none' />
      {usage && total > 0 && cacheKinds.map(kind => {
        const part = (usage.kinds[kind] / total) * length
        const dash = (
          <Circle
            key={kind}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={colors[kind]}
            strokeWidth={stroke}
            fill='none'
            strokeDasharray={`${part} ${length - part}`}
            strokeDashoffset={-offset}
          />
        )
        offset += part
        return part > 0 ? dash : null
      })}
    </Svg>
  )
}

const styles = StyleSheet.create({
  chart: { width: 176, height: 176, alignSelf: 'center', marginTop: 20, marginBottom: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  box: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 10, height: 10, borderRadius: 5 },
})
