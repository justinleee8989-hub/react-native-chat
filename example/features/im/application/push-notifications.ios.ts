import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import * as Notifications from 'expo-notifications'
import { type Href, useRouter } from 'expo-router'
import { acceptWhenListed } from '../calls/accept-when-listed'
import { unreadTotal } from '../domain/model'
import { useT } from '../i18n'
import { CALL_ACCEPT, CALL_CATEGORY, CALL_DECLINE, notifiedCall, notifiedConversation } from './push-notice'
import { calls, pushNotifications, useOpenIMSelector, useShownConversationID } from './store'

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

/** The payload of a notification the app was handed (a remote one's APNs payload). */
const payloadOf = (notification: Notifications.Notification) =>
  (notification.request.trigger as { payload?: unknown } | null)?.payload

/** The calls' notifications still in the list: one still ringing, once the app shows the call itself. */
async function dismissCallNotifications () {
  const presented = await Notifications.getPresentedNotificationsAsync()
  await Promise.all(presented.filter(item => notifiedCall(payloadOf(item)))
    .map(item => Notifications.dismissNotificationAsync(item.request.identifier)))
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
  const tr = useT()

  // A ringing call's 接听 opens the app; 拒接 does not, and asks for the device to be unlocked first:
  // the session it is sent with is in the keychain, which is locked with the device. In the app's
  // language, so again when that changes.
  const accept = tr('call.accept')
  const decline = tr('call.decline')
  useEffect(() => {
    void Notifications.setNotificationCategoryAsync(CALL_CATEGORY, [
      { identifier: CALL_ACCEPT, buttonTitle: accept, options: { opensAppToForeground: true } },
      { identifier: CALL_DECLINE, buttonTitle: decline, options: { opensAppToForeground: false, isDestructive: true, isAuthenticationRequired: true } },
    ]).catch(() => {})
  }, [accept, decline])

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
        // The app shows a call ringing itself: its notification would ring on.
        void dismissCallNotifications().catch(() => {})
      }
    })
    return () => subscription.remove()
  }, [userID])

  // Connected while not in front (started in the background by a call's VoIP push, or connected
  // again there): the server is told so, or it takes the app for one in front and sends the next
  // call over the connection, where nothing shows it, instead of notifying.
  useEffect(() => {
    if (userID && connected && AppState.currentState === 'background')
      void pushNotifications.background(true)
  }, [userID, connected])

  // A tapped notification or one of its actions, also the one that launched the app. Each one once.
  const response = Notifications.useLastNotificationResponse()
  const opened = useRef('')
  useEffect(() => {
    if (!userID || !response)
      return
    const { notification, actionIdentifier } = response
    const key = `${notification.request.identifier}\n${actionIdentifier}`
    if (opened.current === key)
      return
    opened.current = key
    const payload = payloadOf(notification)
    const call = notifiedCall(payload)
    if (call?.ringing && actionIdentifier === CALL_DECLINE) {
      if (call.room)
        void calls.decline(call.room).catch(() => {})
      void Notifications.dismissNotificationAsync(notification.request.identifier).catch(() => {})
      return
    }
    if (call?.ringing && actionIdentifier === CALL_ACCEPT) {
      if (call.room)
        acceptWhenListed(call.room)
      return
    }
    const id = notifiedConversation(payload)
    if (id)
      router.navigate({ pathname: '/chats/[id]', params: { id } } as Href)
  }, [response, router, userID])
}
