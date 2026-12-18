/**
 * The system's own notification, on a computer (the web app, and the desktop app around it, which
 * grants the permission): asked for once, the first time one is wanted. One per chat is shown at
 * a time, the newer replacing the older.
 */
let asked = false
export function showSystemNotice (title: string, body: string, chatID: string, silent: boolean, onClick: () => void) {
  if (typeof Notification === 'undefined')
    return
  const show = () => {
    const notice = new Notification(title, { body, tag: chatID || undefined, silent })
    notice.onclick = () => {
      notice.close()
      onClick()
    }
  }
  if (Notification.permission === 'granted') {
    show()
    return
  }
  if (Notification.permission === 'denied' || asked)
    return
  asked = true
  void Notification.requestPermission().then(result => {
    if (result === 'granted')
      show()
  }).catch(() => {})
}
