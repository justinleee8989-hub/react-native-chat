import { BackHandler } from 'react-native'

/**
 * Back on a call's page: the app goes to the background, as with Home, and the call goes on
 * (ringing, calling or connected). Only the page's own buttons end a call: Back ended it, and was
 * easily pressed by accident. MainActivity moves its task back rather than closing.
 */
export function putAwayCall () {
  BackHandler.exitApp()
}
