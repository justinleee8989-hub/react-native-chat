const { runAndroidBenchmark } = require('./e2ee-android-runner.cjs')

function parse (args) {
  const names = { '--adb': 'adb', '--serial': 'serial', '--binary': 'binary', '--output': 'directory',
    '--source-sha256': 'sourceSHA256', '--binary-sha256': 'binarySHA256', '--benchmark': 'benchmark' }
  const options = {}
  for (let index = 0; index < args.length; index += 2) {
    const name = names[args[index]]
    if (!Object.hasOwn(names, args[index]) || Object.hasOwn(options, name) || !args[index + 1])
      throw new Error('Invalid Android QA arguments')
    options[name] = args[index + 1]
  }
  if (Object.keys(options).length !== Object.keys(names).length)
    throw new Error('Missing Android QA arguments')
  return options
}

async function main () {
  let interrupted = false
  const stop = () => {
    if (!interrupted)
      process.stderr.write('Stop requested. Waiting for the owned sampler; remote exit must be confirmed before another run.\n')
    interrupted = true
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  try {
    const result = await runAndroidBenchmark(parse(process.argv.slice(2)), { interrupted: () => interrupted })
    process.stdout.write(`${JSON.stringify(result)}\n`)
    process.exitCode = result.timingPassed ? 0 : 1
  } catch {
    process.stderr.write('Android QA incomplete. Retain the output directory and inspect xim-e2ee-android-qa.lock; do not restart while remote exit is unknown.\n')
    process.exitCode = 1
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
}

if (require.main === module)
  void main()

module.exports = { parse }
