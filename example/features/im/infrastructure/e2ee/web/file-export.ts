export interface AuthenticatedFileSink {
  write: (bytes: Uint8Array<ArrayBuffer>) => Promise<void>
  close: () => Promise<void>
  abort: () => Promise<void>
}
/** This path is only for an explicit save. Playback never uses persistent
 * plaintext. An atomic sink commits only after every chunk and tail verify.
 */
export async function exportAuthenticatedFile (
  size: number, read: (offset: number, length: number) => Promise<Uint8Array<ArrayBuffer>>,
  sink: AuthenticatedFileSink, current: () => boolean
) {
  const check = () => {
    if (!current())
      throw new Error('File export is no longer active')
  }
  try {
    if (!Number.isSafeInteger(size) || size < 0)
      throw new Error('Invalid encrypted file size')
    check()
    let offset = 0
    do {
      const length = Math.min(65536, size - offset)
      const bytes = await read(offset, length)
      try {
        check()
        if (bytes.byteLength !== length)
          throw new Error('Invalid authenticated file range')
        if (length)
          await sink.write(bytes)
        check()
        offset += length
      } finally {
        bytes.fill(0)
      }
    } while (offset < size)
    check()
    await sink.close()
  } catch (error) {
    await sink.abort().catch(() => {})
    throw error
  }
}

export { exportedFileName } from '../attachment-name.ts'
