const fs = require('node:fs')
const { evaluatePerformance } = require('./e2ee-performance.cjs')

// Offline report only: no app, network request, build or benchmark is started.
try {
  if (process.argv.length !== 3) {
    throw new Error('Usage: node scripts/report-e2ee-performance.cjs <measurement.json>')
  }
  const file = process.argv[2]
  const descriptor = fs.openSync(file, 'r')
  let input
  try {
    const info = fs.fstatSync(descriptor)
    if (!info.isFile() || info.size > 1024 * 1024) {
      throw new Error('Measurement input must be a regular file no larger than 1 MiB')
    }
    input = fs.readFileSync(descriptor, 'utf8')
  } finally {
    fs.closeSync(descriptor)
  }
  const report = evaluatePerformance(JSON.parse(input))
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  process.exitCode = report.timingPassed ? 0 : 1
} catch {
  // Do not echo malformed input, paths, arbitrary error messages or payloads.
  process.stderr.write('Invalid performance evidence. See XIM_E2EE_PERFORMANCE_2026-11-26.md.\n')
  process.exitCode = 2
}
