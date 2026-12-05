/** Keep an explicit export inside its private directory and below native
 * filesystem byte limits, retaining the extension when a long name is cut.
 */
export function exportedFileName (name: string) {
  const value = name.trim().replace(/[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/gu, '_').replace(/^[.\s]+/u, '').trim()
  const extension = value.match(/\.[a-zA-Z0-9]{1,16}$/)?.[0] ?? ''
  const stem = extension ? value.slice(0, -extension.length) : value
  let result = ''
  let bytes = extension.length
  for (const character of stem) {
    const code = character.codePointAt(0)!
    const size = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
    if (bytes + size > 180)
      break
    result += character
    bytes += size
  }
  return result + extension || 'attachment'
}

const voiceTypes: Record<string, string> = {
  '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.webm': 'audio/webm',
}
/** Native recordings carry no MIME type, and the protected players accept only
 * audio/video ones, so name the recorder's container from its file extension.
 */
export function voiceMimeType (uri: string) {
  const extension = uri.split(/[?#]/, 1)[0].match(/\.[a-zA-Z0-9]{1,8}$/)?.[0].toLowerCase()
  return (extension && voiceTypes[extension]) || 'audio/mp4'
}

/** Browser recordings have no file name, so name a voice note by its container. */
export function voiceFileName (mime: string) {
  const type = mime.split(';', 1)[0].trim().toLowerCase()
  return 'voice' + (Object.entries(voiceTypes).find(([, value]) => value === type)?.[0] ?? '')
}

// The names a camera, recorder or picker cache makes up: a UUID, maybe after a word ("recording-…").
const generatedStem = /^(?:[a-z]+[-_])?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Android's photo picker hands over a pick under its media-store number ("1000000050.mp4"), not
// the name it has in the gallery; only for photos and videos, as a document may be named by digits.
const mediaStoreStem = /^\d{6,}$/
const generatedNames: Record<string, string> = { image: 'photo', video: 'video', audio: 'voice' }
/** The name a sent attachment shows: its own, unless the device made one up for a capture or a
 * pick, which reads as "photo.jpg", "video.mov" or, for a voice note, by its container. A made-up
 * JPEG is ".jpg" on every platform (Android's camera says ".jpeg"). */
export function attachmentFileName (type: string, name: string, mime: string) {
  if (type === 'audio')
    return voiceFileName(mime)
  const extension = name.match(/\.[a-zA-Z0-9]{1,16}$/)?.[0] ?? ''
  const stem = extension ? name.slice(0, -extension.length) : name
  const generated = generatedStem.test(stem) || ((type === 'image' || type === 'video') && mediaStoreStem.test(stem))
  if (!generated)
    return name
  const suffix = extension.toLowerCase()
  return (generatedNames[type] ?? 'file') + (suffix === '.jpeg' ? '.jpg' : suffix)
}
