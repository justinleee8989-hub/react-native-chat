import { exportedFileName, type AuthenticatedFileSink } from './file-export.ts'

interface DesktopFiles {
  version: 1
  create: (name: string, size: number) => Promise<string>
  write: (token: string, bytes: Uint8Array) => Promise<void>
  /** 'revealed': a type the shell does not start (a program, an archive…) is shown in Finder instead. */
  open: (token: string) => Promise<'opened' | 'revealed' | undefined>
  discard: (token: string) => Promise<void>
}
const bridge = () => (globalThis as { ximDesktopFiles?: DesktopFiles }).ximDesktopFiles

/** Whether the desktop app can open a received file in its default app (`desktop/e2ee/file-open-ipc.cjs`). */
export function hasDesktopFileOpen () {
  return bridge()?.version === 1
}

/** The decrypted file goes to the desktop shell by parts; `close` opens it in the file's default app. */
export async function desktopOpenSink (name: string, size: number): Promise<AuthenticatedFileSink> {
  const files = bridge()
  if (files?.version !== 1)
    throw new Error('Desktop file open is unavailable')
  const token = await files.create(exportedFileName(name), size)
  let active = true
  return {
    async write (bytes) {
      if (!active)
        throw new Error('Desktop file open is no longer active')
      await files.write(token, bytes)
    },
    async close () {
      active = false
      await files.open(token)
    },
    async abort () {
      if (!active)
        return
      active = false
      await files.discard(token)
    },
  }
}
