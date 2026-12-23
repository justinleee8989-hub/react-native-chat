import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import * as Notifications from 'expo-notifications'
import { type Href, useRouter } from 'expo-router'
import { unreadTotal } from '../domain/model'
import { notifiedConversation } from './push-notice'
import { pushNotifications, useOpenIMSelector, useShownConversationID } from './store'

// In the front the app says what came itself (its banner): the server does not notify a foreground
// app, and one that came anyway, in the moment before the app said it was back, shows nothing.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
})

/**
 * The icon's count and the server's (which counts on from it for its next notification). With no
 * count the notifications still in the list go too.
 */
function showBadge (count: number, signedIn: boolean) {
  void Notifications.setBadgeCountAsync(count).catch(() => {})
  if (signedIn)
    void pushNotifications.badge(count)
  if (!count)
    void Notifications.dismissAllNotificationsAsync().catch(() => {})
}

/**
 * The server's offline notifications on iOS (docs/openim/IOS_PUSH_TIER1_DESIGN_2026-12-23.md), for
 * whoever is signed in: asks once whether XIM may notify, gives the server the device's APNs token
 * on every connection, says when the app goes to the background and comes back, opens the
 * conversation a notification is about, and keeps the icon's count at the chats' unread count.
 */
export function usePushNotifications () {
  const userID = useOpenIMSelector(state => state.session?.userID ?? '', [])
  const connected = useOpenIMSelector(state => state.status === 'connected', [])
  // Without the chat on screen: what arrives there is read at once (see `useShownConversationID`).
  const shownID = useShownConversationID()
  const unread = useOpenIMSelector(
    state => unreadTotal(shownID ? state.conversations.filter(item => item.conversationID !== shownID) : state.conversations),
    [shownID]
  )
  const router = useRouter()

  useEffect(() => {
    if (!userID || !connected)
      return
    let current = true
    void (async () => {
      const permission = await Notifications.getPermissionsAsync()
      // iOS asks the user once; after that the answer stands until they change it in Settings.
      const granted = permission.granted || (permission.canAskAgain && (await Notifications.requestPermissionsAsync()).granted)
      if (!granted || !current)
        return
      const { data } = await Notifications.getDevicePushTokenAsync()
      if (current && typeof data === 'string' && data)
        await pushNotifications.register(data)
    })().catch(() => {})
    return () => {
      current = false
    }
  }, [userID, connected])

  // Signed out, the icon has no count and the notifications of the account that left go.
  const count = userID ? unread : 0
  const shown = useRef(count)
  useEffect(() => {
    shown.current = count
    showBadge(count, !!userID)
  }, [count, userID])

  // Said at once on the way to the background: iOS suspends the app, and its connection with it, a
  // few seconds later, and until then the server would send messages over it instead of notifying.
  // Back in front the icon is set again: notifications raised it while the unread count may not
  // have moved (read elsewhere meanwhile, a call).
  useEffect(() => {
    if (!userID)
      return
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        void pushNotifications.background(true)
      } else if (state === 'active') {
        void pushNotifications.background(false)
        showBadge(shown.current, true)
      }
    })
    return () => subscription.remove()
  }, [userID])

  // A tapped notification, also the one that launched the app. Each one once.
  const response = Notifications.useLastNotificationResponse()
  const opened = useRef('')
  useEffect(() => {
    if (!userID || !response || opened.current === response.notification.request.identifier)
      return
    opened.current = response.notification.request.identifier
    const trigger = response.notification.request.trigger as { payload?: unknown } | null
    const id = notifiedConversation(trigger?.payload)
    if (id)
      router.navigate({ pathname: '/chats/[id]', params: { id } } as Href)
  }, [response, router, userID])
}
