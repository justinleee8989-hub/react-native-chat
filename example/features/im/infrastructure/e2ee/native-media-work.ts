import { createWorkerAdmission } from './worker-admission.ts'

// Rust shares one media worker across range reads, thumbnails and file exports.
// Reserve before submitting; cancellation must not release a running native job.
const admission = createWorkerAdmission(() => true)

export async function runNativeMediaWork<T> (work: () => Promise<T>, current: () => boolean, signal?: AbortSignal): Promise<T> {
  const requireCurrent = () => {
    if (!current() || signal?.aborted)
      throw new Error('Native media operation is no longer active')
  }
  requireCurrent()
  await admission.media(signal)
  try {
    requireCurrent()
    return await work()
  } finally {
    admission.releaseMedia()
  }
}
