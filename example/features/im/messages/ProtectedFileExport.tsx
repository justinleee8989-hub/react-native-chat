import type { EncryptedAttachmentDescriptor } from '../domain/types'

// Native files use the existing authenticated temporary-file/share lifecycle.
export const ProtectedFileExport: (props: { media: EncryptedAttachmentDescriptor }) => null = () => null
