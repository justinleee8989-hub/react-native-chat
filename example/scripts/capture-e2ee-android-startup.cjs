const { captureAndroidStartup } = require('./e2ee-android-startup-capture.cjs')

function parse (args) {
  const names = { '--adb': 'adb', '--serial': 'serial', '--package': 'packageName', '--output': 'directory' }
  const options = {}
  for (let index = 0; index < args.length; index += 2) {
    if (!Object.hasOwn(names, args[index]) || Object.hasOwn(options, names[args[index]]) || !args[index + 1])
      throw new Error('Invalid Android startup capture arguments')
    options[names[args[index]]] = args[index + 1]
  }
  if (Object.keys(options).length !== Object.keys(names).length)
    throw new Error('Missing Android startup capture arguments')
  return options
}

async function main () {
  try {
    const result = await captureAndroidStartup(parse(process.argv.slice(2)))
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } catch {
    process.stderr.write('Startup diagnostic capture incomplete. Keep any output for inspection; no performance result was produced.\n')
    process.exitCode = 1
  }
}

if (require.main === module)
  void main()

module.exports = { parse }
