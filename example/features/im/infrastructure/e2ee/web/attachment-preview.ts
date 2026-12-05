function videoFrame (video: HTMLVideoElement, current: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    const clear = () => {
      clearTimeout(timer); video.removeEventListener('loadeddata', ready); video.removeEventListener('error', failed)
    }
    const failed = () => {
      clear(); reject(new Error('Attachment preview is unavailable'))
    }
    const ready = () => {
      clear(); if (current())
        resolve(); else
        reject(new Error('Attachment preview is no longer active'))
    }
    const timer = setTimeout(failed, 20000)
    video.addEventListener('loadeddata', ready, { once: true })
    video.addEventListener('error', failed, { once: true })
    video.load()
  })
}
/** Selected local media only. The original never gets a network/public URL;
 * decoded surfaces and object capabilities are released after a small JPEG.
 */
export async function createWebAttachmentPreview (source: Blob, kind: 'image' | 'video', current: () => boolean): Promise<Uint8Array> {
  let image: ImageBitmap | undefined
  let video: HTMLVideoElement | undefined
  let uri: string | undefined
  let bytes: Uint8Array | undefined
  const canvas = document.createElement('canvas')
  const check = () => {
    if (!current())
      throw new Error('Attachment preview is no longer active')
  }
  try {
    check()
    let width: number
    let height: number
    let surface: CanvasImageSource
    if (kind === 'image') {
      image = await createImageBitmap(source)
      width = image.width
      height = image.height
      surface = image
    } else {
      uri = URL.createObjectURL(source)
      video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.preload = 'auto'
      video.src = uri
      await videoFrame(video, current)
      width = video.videoWidth
      height = video.videoHeight
      surface = video
    }
    check()
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 80000000)
      throw new Error('Attachment preview dimensions are unavailable')
    const scale = Math.min(1, 720 / Math.max(width, height))
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context)
      throw new Error('Attachment preview is unavailable')
    context.drawImage(surface, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Attachment preview failed')), 'image/jpeg', 0.65))
    check()
    if (!blob.size || blob.size > 2097152 || blob.type !== 'image/jpeg')
      throw new Error('Attachment preview exceeds its limit')
    bytes = new Uint8Array(await blob.arrayBuffer())
    check()
    const result = bytes
    bytes = undefined
    return result
  } finally {
    bytes?.fill(0)
    image?.close()
    if (video) {
      video.pause(); video.removeAttribute('src'); video.load()
    }
    if (uri)
      URL.revokeObjectURL(uri)
    canvas.width = 0
    canvas.height = 0
  }
}
