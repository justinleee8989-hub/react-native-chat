/** The browser manages its own cache; 数据与存储 only explains that on the web. */
export type CacheKind = 'video' | 'image' | 'file' | 'voice' | 'other'
export interface CacheUsage {
  kinds: Record<CacheKind, number>
  database: number
}
export const cacheKinds: CacheKind[] = ['video', 'image', 'file', 'voice', 'other']
export const cacheUsageSupported = false

export async function readCacheUsage (): Promise<CacheUsage> {
  return { kinds: { video: 0, image: 0, file: 0, voice: 0, other: 0 }, database: 0 }
}
export async function clearCache (kinds: CacheKind[]) {
  void kinds
  return 0
}
