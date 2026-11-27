#!/usr/bin/env node
// XIM web release: exports the web build with its own build ID and writes /version.json, which
// open pages poll to learn that a newer build is served (they then ask to reload).
//
//   node scripts/web-release.mjs <new-output-dir>
//
// The host must serve index.html and version.json uncached (Cache-Control: no-cache) and may
// cache /_expo/static/ for good (file names carry content hashes). scripts/web-serve.mjs does
// exactly that and is the reference; docs/openim/APP_UPDATES.md has the nginx equivalent.
// EXPO_PUBLIC_* variables are inlined as for any export.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function fail (message) {
  console.error(`web-release: ${message}`)
  process.exit(1)
}

export function buildID (date, commit) {
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
  return `${stamp}-${/^[0-9a-f]{7,12}$/.test(commit) ? commit : 'local'}`
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [outArg, ...extra] = process.argv.slice(2)
  if (!outArg || extra.length)
    fail('usage: node scripts/web-release.mjs <new-output-dir>')
  const out = resolve(outArg)
  if (existsSync(out))
    fail(`${out} exists; give a new directory`)
  let commit = ''
  try {
    commit = execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], { cwd: project, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {}
  const build = buildID(new Date(), commit)
  const version = JSON.parse(readFileSync(join(project, 'app.json'), 'utf8')).expo.version
  for (const [name, value] of Object.entries(process.env).filter(([name]) => name.startsWith('EXPO_PUBLIC_')))
    console.log(`  ${name}=${value}`)
  console.log(`exporting web build ${build} (version ${version})`)
  execFileSync('node', ['scripts/prepare-openim-web.cjs'], { cwd: project, stdio: 'inherit' })
  execFileSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', out], {
    cwd: project, stdio: 'inherit', env: { ...process.env, EXPO_PUBLIC_XIM_WEB_BUILD: build },
  })
  writeFileSync(join(out, 'version.json'), JSON.stringify({ build, version }) + '\n')
  console.log(`done: ${out} (build ${build}). Deploy everything else first and version.json last.`)
}
