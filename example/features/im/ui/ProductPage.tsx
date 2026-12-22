import React, { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { type Href, useFocusEffect, useRouter } from 'expo-router'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useT } from '../i18n'
import { useDesktopNavigation } from '../navigation/DesktopNavigation'
import { useInDetailPane } from '../navigation/detail-pane'
import { ProductToast } from '../shared/ProductToast'
import { useAwaitingServer, useShownError, useUnreachable } from '../shared/useConnectionNotice'
import { EndReachedProvider, useEndReached } from './end-reached'
import { useProductLayout } from './preferences'
import { ProductHeader } from './primitives'
import { ProductIcon } from './ProductIcon'
import { ProductPressable as Pressable } from './ProductPressable'
import { ProductSkeleton, type ProductSkeletonKind } from './ProductSkeleton'
import { useProductTheme } from './theme'

export function ProductPage ({
  title,
  subtitle,
  root,
  busy,
  spinning,
  error,
  backgroundError = false,
  right,
  children,
  headerContent,
  white = false,
  alwaysShowBack = false,
  initialLoading = false,
  loading = false,
  skeleton = 'list',
  skeletonGroup = false,
  onRetry,
  onReconnect = onRetry,
  onRefresh,
  refreshing = false,
  scrollRef,
  adjustForKeyboard = false,
  overlay,
  backHref = '/(tabs)/contacts',
  headerHidden = false,
  onBack,
  onClose,
  onEndReached,
}: React.PropsWithChildren<{
  title: string
  subtitle?: string
  root?: boolean
  busy: boolean
  /** Whether the floating spinner shows `busy`: false for a quiet refresh (`useTask`). Defaults to `busy`. */
  spinning?: boolean
  error: string
  /**
   * `error` is the failure of a load the page made by itself (`useTask`): while the server has not
   * answered (`useAwaitingServer`) it is not said, and the load runs again once it does. A failure of
   * what the user did is.
   */
  backgroundError?: boolean
  right?: React.ReactNode
  headerContent?: React.ReactNode
  white?: boolean
  alwaysShowBack?: boolean
  /** The first load has not finished: `children` are replaced by a `skeleton` of the page's shape. */
  initialLoading?: boolean
  /**
   * The first load has not finished, and the page draws its own structure with placeholders only
   * where the data goes. Preferred when the structure does not depend on the data.
   */
  loading?: boolean
  skeleton?: ProductSkeletonKind
  /** The `profile` skeleton stands in for a group (rounded-square avatar). */
  skeletonGroup?: boolean
  onRetry?: () => void
  /** Run when the server answers again and the page's last load failed; `onRetry` by default. */
  onReconnect?: () => void
  /**
   * Pull to refresh (iOS, Android). `refreshing` while a refresh the page shows itself runs (the
   * pull's spinner, or a header button's); the floating busy spinner then stays hidden.
   */
  onRefresh?: () => void
  refreshing?: boolean
  /** The page's scroll view, for a page that scrolls itself (the contacts letter index). */
  scrollRef?: React.Ref<React.ComponentRef<typeof ScrollView>>
  /** Keep form actions reachable above the keyboard; dragging also dismisses it. */
  adjustForKeyboard?: boolean
  /** Drawn over the scrolling area and not scrolled with it (the contacts letter index). */
  overlay?: React.ReactNode
  backHref?: Href
  /** No header row: the page's own content opens it (我的 starts with the profile card). */
  headerHidden?: boolean
  /** Back stays on this route and undoes a step of the page instead (a code typed twice). */
  onBack?: () => void
  /**
   * More to read: run when the page is scrolled near its end, or its content does not fill it (a
   * page that read only a few rows fills itself). It may run again before the last read ends.
   */
  onEndReached?: () => void
  /**
   * The page is a panel beside another page (a chat's info, on a desktop): a close button in place of
   * 返回, and no toast of its own, as the page beside it shows them.
   */
  onClose?: () => void
}>) {
  const PageScrollView = adjustForKeyboard ? KeyboardAwareScrollView : ScrollView
  // Reads on near the end: `onEndReached`, and any 加载更多 (`LoadMore`) in the page.
  const endReached = useEndReached(onEndReached)
  const setScrollRef = useCallback((scrollView: React.ComponentRef<typeof ScrollView> | null) => {
    if (typeof scrollRef === 'function')
      return scrollRef(scrollView)
    if (scrollRef)
      scrollRef.current = scrollView
  }, [scrollRef])
  const tr = useT()
  const router = useRouter()
  const navigation = useDesktopNavigation()
  const { desktop } = useProductLayout()
  const inDetailPane = useInDetailPane()
  const t = useProductTheme()
  // The inset is padded from JS, not by SafeAreaView: a native SafeAreaView applies it a frame after
  // it mounts, so a tab opened for the first time drew its title under the status bar, then jumped.
  const insets = useSafeAreaInsets()
  // While the server cannot be reached, the page says so in its header as the chat list does, over
  // whatever it has. A load it made by itself (or its first load) that failed before the server
  // answered (`useAwaitingServer`) is not said, and runs again once the server answers. What the user
  // did and failed is said (`useTask` words it as the want of the server).
  const unreachable = useUnreachable()
  const awaiting = useAwaitingServer()
  const quietFailure = !!error && (backgroundError || loading || initialLoading)
  const shownError = useShownError(error, quietFailure)
  const failedAwaiting = useRef(false)
  const reconnect = useEffectEvent(() => onReconnect?.())
  useEffect(() => {
    if (awaiting) {
      if (quietFailure)
        failedAwaiting.current = true
      return
    }
    if (!failedAwaiting.current)
      return
    failedAwaiting.current = false
    reconnect()
  }, [awaiting, quietFailure])
  const back = onBack ?? (
    onClose ? undefined : !alwaysShowBack && (root || (desktop && navigation?.canGoBackInSection === false))
      ? undefined
      : () => {
        if (router.canGoBack())
          router.back()
        else
          router.replace(backHref)
      })
  // Android's back key does what the page's back arrow does. Left to the system, a page opened from
  // 我的 with nothing under it in its stack closed the app's window, which came back on 消息.
  // A ref, not useEffectEvent: the listener runs from the focus effect's callback, which the hooks
  // lint rule does not count as an effect.
  const backKey = useRef(back)
  useEffect(() => {
    backKey.current = back
  })
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'android' || headerHidden)
      return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      backKey.current?.()
      return !!backKey.current
    })
    return () => subscription.remove()
  }, [headerHidden]))
  // A list page is white on a phone and in a desktop's list column. In the detail pane beside it, it
  // has the pane's grey, as every other page there: its rows stay white.
  const background = white && !inDetailPane ? t.page : t.bg
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: background }}>
      <View
        style={{
          flex: 1,
          width: '100%',
          maxWidth: !root && desktop ? 680 : undefined,
          alignSelf: 'center',
        }}
      >
        {!headerHidden && <ProductHeader
          detail={!root}
          backgroundColor={background}
          title={title}
          subtitle={unreachable ? tr('status.offlineShort') : subtitle}
          large={root}
          right={onClose ? <ProductIconButton name='close' label={tr('common.close')} onPress={onClose} /> : right}
          onBack={back}
        />}
        {headerContent}
        <View style={{ flex: 1 }}>
          <PageScrollView
            ref={setScrollRef}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps='handled'
            keyboardDismissMode={adjustForKeyboard ? 'on-drag' : 'none'}
            contentContainerStyle={{ paddingBottom: 40 }}
            {...endReached.scrollProps}
            refreshControl={onRefresh && (
              // The platform's own spinner, as on the chat list.
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            )}
          >
            {!!shownError && (
              <Text accessibilityRole='alert' style={{ padding: 16, color: t.danger }}>
                {shownError}
              </Text>
            )}
            {(initialLoading || loading) && !!shownError && onRetry && (
              <Pressable accessibilityRole='button' accessibilityLabel={tr('common.reload')} disabled={busy} onPress={onRetry} style={{ padding: 20, alignItems: 'center' }}>
                <Text style={{ color: t.accent }}>{tr('common.reload')}</Text>
              </Pressable>
            )}
            {/* A failure that is not said (see `shownError`) leaves the skeleton up: the load runs again. */}
            {initialLoading
              ? !shownError && <ProductSkeleton kind={skeleton} group={skeletonGroup} />
              : <EndReachedProvider value={endReached.context}>{children}</EndReachedProvider>}
          </PageScrollView>
          {overlay}
          {/* Floats over the content: in the flow it pushed the page down on every refresh (pages
              refresh on focus), and back up when the refresh ended. */}
          {(spinning ?? busy) && !initialLoading && !loading && !refreshing && (
            <ActivityIndicator accessibilityLabel={tr('common.processing')} color={t.accent} style={styles.busy} pointerEvents='none' />
          )}
        </View>
        {!onClose && <ProductToast />}
      </View>
    </View>
  )
}
/**
 * `busy`, held for at least `minimum` ms once it starts: a reload that answers at once still shows
 * its spinner long enough to read as having happened, instead of a flash that looks like nothing.
 */
function useVisibleBusy (busy: boolean, minimum = 600) {
  const [held, setHeld] = useState(false)
  const since = useRef(0)
  useEffect(() => {
    if (busy) {
      since.current = Date.now()
      setHeld(true)
      return
    }
    const left = minimum - (Date.now() - since.current)
    if (left <= 0) {
      setHeld(false)
      return
    }
    const timer = setTimeout(() => setHeld(false), left)
    return () => clearTimeout(timer)
  }, [busy, minimum])
  return busy || held
}

export function ProductIconButton ({
  name,
  label,
  onPress,
  busy = false,
}: {
  name: React.ComponentProps<typeof ProductIcon>['name']
  label: string
  onPress: () => void
  /** The icon becomes the platform spinner and the button waits, as `ProductButton` does (0.6s at least). */
  busy?: boolean
}) {
  const t = useProductTheme()
  const waiting = useVisibleBusy(busy)
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ busy: waiting, disabled: waiting }}
      disabled={waiting}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? t.surface2 : undefined,
      })}
    >
      {waiting ? <ActivityIndicator size='small' color={t.text} /> : <ProductIcon name={name} color={t.text} />}
    </Pressable>
  )
}
export function ProductSection ({
  children,
  variant = 'group',
  side = false,
}: React.PropsWithChildren<{ variant?: 'group' | 'list', side?: boolean }>) {
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  return (
    <Text
      style={{
        color: t.text2,
        fontSize: 13,
        lineHeight: 18,
        paddingHorizontal: variant === 'group' ? 32 : 20,
        paddingTop: variant === 'group' ? 24 : side && desktop ? 18 : 22,
        paddingBottom: variant === 'group' ? 8 : 6,
      }}
    >
      {children}
    </Text>
  )
}
export function ProductInset ({ children }: React.PropsWithChildren) {
  return <View style={{ marginHorizontal: 16, gap: 24 }}>{children}</View>
}

export function ProductEmpty ({ title, subtitle }: { title: string, subtitle?: string }) {
  const t = useProductTheme()
  return (
    <View style={{ paddingVertical: 72, paddingHorizontal: 40, alignItems: 'center' }}>
      <Text
        style={{
          color: t.text2,
          fontSize: 16,
          lineHeight: 22,
          fontWeight: '600',
          textAlign: 'center',
          marginBottom: 4,
        }}
      >
        {title}
      </Text>
      {!!subtitle && (
        <Text style={{ color: t.text3, fontSize: 14, lineHeight: 22, textAlign: 'center' }}>
          {subtitle}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  busy: { position: 'absolute', top: 8, alignSelf: 'center' },
})
