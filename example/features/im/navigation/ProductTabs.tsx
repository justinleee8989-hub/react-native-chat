import React from 'react'
import { StyleSheet, useWindowDimensions } from 'react-native'
import { Tabs } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useOpenIM } from '../application/store'
import { useUpdateDeferred } from '../application/update-notice'
import { useT } from '../i18n'
import { badgeCount } from '../ui/badge-count'
import { useProductLayout } from '../ui/preferences'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductColors } from '../ui/theme'
import ProductShell from './ProductShell'
import { usePendingRequests } from './usePendingRequests'

// The tab badge is placed against the icon's right edge and measured inside the icon's width, which
// cut 99+ down to "9…". A count past 99 gets the width its three characters need, which grow with
// the system text size. React Navigation's `Badge` is 18pt with 13pt text (three quarters of it):
// "99+" at that size is about 20pt wide, and keeps 6pt each side.
const WIDE_BADGE_TEXT = 20
const WIDE_BADGE_INSET = 6
const badge = (count: number) => (count ? badgeCount(count) : undefined)
const badgeStyle = (count: number, fontScale: number) =>
  (count > 99 ? { width: Math.ceil(WIDE_BADGE_TEXT * fontScale + 2 * WIDE_BADGE_INSET), paddingHorizontal: 0 } : undefined)

export default function ProductTabs () {
  const tr = useT()
  const { desktop } = useProductLayout()
  const pending = usePendingRequests(!desktop)
  const insets = useSafeAreaInsets()
  const { fontScale } = useWindowDimensions()
  const colors = useProductColors()
  const updateDeferred = useUpdateDeferred()
  const { session, conversations } = useOpenIM('session', 'conversations')
  const unread = conversations.reduce(
    (total, conversation) => total + (conversation.unreadCount || 0),
    0
  )
  if (!session)
    return null
  return (
    <ProductShell master>
      <Tabs
        backBehavior='initialRoute'
        screenOptions={{
          headerShown: false,
          // A tab not shown does no work: it re-rendered on every store change (a message, a status)
          // while another tab or a chat was in front, and the switch back waited on that work.
          freezeOnBlur: true,
          tabBarPosition: 'bottom',
          tabBarActiveTintColor: colors.badge,
          tabBarInactiveTintColor: colors.date,
          tabBarStyle: {
            display: desktop ? 'none' : 'flex',
            height: 60 + insets.bottom,
            backgroundColor: colors.headerBackground,
            borderColor: colors.divider,
          },
          tabBarLabelStyle: { fontSize: 10.5, fontWeight: '500' },
          sceneStyle: { backgroundColor: colors.background },
        }}
      >
        <Tabs.Screen
          name='chats'
          options={{
            title: tr('tab.chats'),
            tabBarBadge: badge(unread),
            tabBarBadgeStyle: badgeStyle(unread, fontScale),
            tabBarIcon: ({ focused, size }) => (
              <ProductIcon name='chat' size={size} color={focused ? colors.badge : colors.date} />
            ),
          }}
        />
        <Tabs.Screen
          name='calls'
          options={{
            title: tr('tab.calls'),
            tabBarIcon: ({ focused, size }) => (
              <ProductIcon name='phone' size={size} color={focused ? colors.badge : colors.date} />
            ),
          }}
        />
        <Tabs.Screen
          name='contacts'
          options={{
            title: tr('tab.contacts'),
            tabBarBadge: badge(pending),
            tabBarBadgeStyle: badgeStyle(pending, fontScale),
            tabBarIcon: ({ focused, size }) => (
              <ProductIcon name='users' size={size} color={focused ? colors.badge : colors.date} />
            ),
          }}
        />
        <Tabs.Screen
          name='groups'
          options={{
            href: null,
            title: tr('tab.groups'),
            tabBarIcon: ({ focused, size }) => (
              <ProductIcon name='users' size={size} color={focused ? colors.badge : colors.date} />
            ),
          }}
        />
        <Tabs.Screen
          name='me'
          options={{
            title: tr('tab.me'),
            // An update put off with "Later": a dot, no number, until the About page is opened.
            tabBarBadge: updateDeferred ? '' : undefined,
            tabBarBadgeStyle: updateDeferred ? styles.dot : undefined,
            tabBarAccessibilityLabel: updateDeferred ? `${tr('tab.me')}, ${tr('about.updateDot')}` : undefined,
            tabBarIcon: ({ focused, size }) => (
              <ProductIcon name='user' size={size} color={focused ? colors.badge : colors.date} />
            ),
          }}
        />
        <Tabs.Screen name='index' options={{ href: null }} />
      </Tabs>
    </ProductShell>
  )
}

const styles = StyleSheet.create({
  // React Navigation's badge with no text, shrunk to a dot at the icon's corner.
  dot: { minWidth: 10, width: 10, height: 10, borderRadius: 5, paddingHorizontal: 0, marginTop: 2 },
})
