const { runAndroidStartup } = require('./e2ee-android-startup-runner.cjs')

function parse (args) {
  const names = { '--adb': 'adb', '--serial': 'serial', '--package': 'packageName', '--component': 'component',
    '--output': 'directory', '--apk-sha256': 'apkSHA256', '--source-sha256': 'sourceSHA256' }
  const options = {}
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--isolated-qa' && !options.isolatedQA) {
      options.isolatedQA = true
      continue
    }
    const name = names[args[index]]
    if (!Object.hasOwn(names, args[index]) || Object.hasOwn(options, name) || !args[index + 1])
      throw new Error('Invalid Android startup arguments')
    options[name] = args[++index]
  }
  if (options.isolatedQA !== true || Object.keys(options).length !== Object.keys(names).length + 1)
    throw new Error('Missing Android startup arguments or isolated QA acknowledgement')
  return options
}

async function main () {
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  try {
    const result = await runAndroidStartup({ ...parse(process.argv.slice(2)), signal: controller.signal })
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } catch {
    process.stderr.write('Startup observation incomplete. Retain evidence and inspect locks before retrying.\n')
    process.exitCode = 1
  } finally {
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
  }
}

if (require.main === module)
  void main()

module.exports = { parse }
