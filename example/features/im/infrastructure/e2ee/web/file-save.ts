import { ProductError } from '../../../shared/product-error.ts'
import { exportedFileName, type AuthenticatedFileSink } from './file-export.ts'

type Picker = (options: { suggestedName: string }) => Promise<{ createWritable: () => Promise<AuthenticatedFileSink> }>
const fallbackLimit = 32 * 1024 * 1024
/** Invoke synchronously from the save button so the browser owns confirmation.
 * Browser downloads without an atomic file picker are bounded in memory.
 */
export function chooseExportSink (name: string, size: number, current: () => boolean): Promise<AuthenticatedFileSink> {
  const safeName = exportedFileName(name)
  const picker = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker
  if (!current() || !Number.isSafeInteger(size) || size < 0)
    return Promise.reject(new Error('File export is unavailable'))
  if (picker)
    return picker.call(window, { suggestedName: safeName }).then(async file => {
      if (!current())
        throw new Error('File export is no longer active')
      const sink = await file.createWritable()
      if (!current()) {
        await sink.abort()
        throw new Error('File export is no longer active')
      }
      return sink
    })
  if (size > fallbackLimit)
    return Promise.reject(new ProductError('e2ee.fileSaveBrowser'))
  let active = true
  let total = 0
  const chunks: Uint8Array<ArrayBuffer>[] = []
  const clear = () => {
    active = false; chunks.forEach(bytes => bytes.fill(0)); chunks.length = 0
  }
  return Promise.resolve({
    async write (bytes) {
      if (!active || !current() || bytes.byteLength > size - total)
        throw new Error('File export is unavailable')
      chunks.push(Uint8Array.from(bytes))
      total += bytes.byteLength
    },
    async close () {
      if (!active || !current() || total !== size)
        throw new Error('File export is incomplete')
      const blob = new Blob(chunks, { type: 'application/octet-stream' })
      clear()
      const uri = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      try {
        anchor.href = uri
        anchor.download = safeName
        anchor.rel = 'noopener'
        document.body.appendChild(anchor)
        anchor.click()
      } finally {
        anchor.remove()
        // Revoke after the browser has acquired the user-requested download.
        setTimeout(() => URL.revokeObjectURL(uri), 1000)
      }
    },
    async abort () {
      clear()
    },
  })
}
