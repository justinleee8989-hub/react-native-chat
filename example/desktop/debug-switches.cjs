// A release build refuses to start with a debugger or V8 flags on its command line.
//
// The Electron fuses (desktop-updates/package.mjs) turn off --inspect, NODE_OPTIONS and
// ELECTRON_RUN_AS_NODE, but --remote-debugging-port and --remote-debugging-pipe are Chromium's own
// switches, which no fuse covers: any program of the same user could start the signed app with one,
// attach to the page and read its decrypted messages and group keys, or use its key-vault handles
// (the device keys stay in the vault) (FRONTEND_SECURITY_REVIEW_2026-12-24.md, 中-1 and 中-2).
// Development (`electron .`, process.defaultApp) keeps them.
const debuggingSwitches = [
  'remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-allow-origins',
  'inspect', 'inspect-brk', 'inspect-port', 'inspect-brk-node', 'js-flags',
]

/** The debugging switches on this command line. */
function debuggingSwitchesOn (commandLine) {
  return debuggingSwitches.filter(name => commandLine.hasSwitch(name))
}

/** Quits a release build started with a debugging switch; true when it did. */
function refuseDebugging (app, { defaultApp = process.defaultApp } = {}) {
  if (defaultApp || !app.commandLine)
    return false
  if (!debuggingSwitchesOn(app.commandLine).length)
    return false
  app.exit(1)
  return true
}

module.exports = { debuggingSwitches, debuggingSwitchesOn, refuseDebugging }
