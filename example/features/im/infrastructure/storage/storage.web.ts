import { isDesktopApp } from '../../shared/desktop-app'

// Each browser tab can sign into a different test account; refresh keeps that tab's session.
// The desktop app has one window and keeps its login across restarts, as the phone apps do.
const area = () => typeof window === 'undefined' ? undefined : isDesktopApp ? localStorage : sessionStorage

export const storage = {
  async getItem(key: string) {
    return area()?.getItem(key) ?? null
  },
  async setItem(key: string, value: string) {
    area()!.setItem(key, value)
  },
  async removeItem(key: string) {
    area()!.removeItem(key)
  },
}
