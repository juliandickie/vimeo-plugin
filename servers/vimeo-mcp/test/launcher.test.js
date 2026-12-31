// Tests for the launcher wiring - scripts/run-mcp.mjs main() and the
// launcher-side factories in scripts/resolve-token.mjs (findOp, makeExecOp,
// makeReadConfigFile). Imported across the package boundary by relative
// path, like resolve-token.test.js. The one contract that must never
// regress silently - the child env receives the resolved token, and the
// token never appears in argv.

import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { main } from '../../../scripts/run-mcp.mjs'
import { findOp, makeExecOp, makeReadConfigFile, OP_TIMEOUT_MS } from '../../../scripts/resolve-token.mjs'

const tempDirs = []
after(() => {
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true })
})

function tempDir (prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(d)
  return d
}

function tempServerDir () {
  const dataDir = tempDir('vimeo-launcher-test-')
  mkdirSync(join(dataDir, 'vimeo-mcp'), { recursive: true })
  writeFileSync(join(dataDir, 'vimeo-mcp', 'index.js'), '// stub server\n')
  return dataDir
}

function harness (env, extra = {}) {
  const calls = { spawn: [], stderr: [], exit: [] }
  const child = new EventEmitter()
  const deps = {
    env,
    spawn: (cmd, args, opts) => { calls.spawn.push({ cmd, args, opts }); return child },
    stderrWrite: (s) => { calls.stderr.push(s) },
    exit: (code) => { calls.exit.push(code) },
    execPath: '/fake/node',
    ...extra
  }
  return { calls, child, deps }
}

test('main spawns the server with the resolved token in the child env, never in argv', async () => {
  const dataDir = tempServerDir()
  const { calls, deps } = harness({ VIMEO_MCP_DATA: dataDir, VIMEO_ACCESS_TOKEN: 'envtok-secret' })
  const child = await main(deps)
  assert.ok(child, 'main returns the child')
  assert.equal(calls.exit.length, 0)
  assert.equal(calls.spawn.length, 1)
  const { cmd, args, opts } = calls.spawn[0]
  assert.equal(cmd, '/fake/node')
  assert.deepEqual(args, [join(dataDir, 'vimeo-mcp', 'index.js')])
  assert.equal(opts.stdio, 'inherit')
  assert.equal(opts.env.VIMEO_ACCESS_TOKEN, 'envtok-secret')
  assert.ok(!JSON.stringify([cmd, args]).includes('envtok-secret'), 'token must never appear in argv')
  assert.deepEqual(calls.stderr, [], 'env-sourced token is not announced')
})

test('main resolves through an op ref, announces the source, and hands the op token to the child', async () => {
  const dataDir = tempServerDir()
  const { calls, deps } = harness(
    { VIMEO_MCP_DATA: dataDir, VIMEO_TOKEN_OP_REF: 'op://V/Item/token' },
    { execOp: async () => 'optok-secret\n' }
  )
  await main(deps)
  assert.equal(calls.spawn.length, 1)
  assert.equal(calls.spawn[0].opts.env.VIMEO_ACCESS_TOKEN, 'optok-secret')
  assert.ok(calls.stderr.some((s) => s.includes('resolved from 1password')))
})

test('main aborts with exit 1 when VIMEO_MCP_DATA is missing, before any token work', async () => {
  const { calls, deps } = harness({})
  await main(deps)
  assert.deepEqual(calls.exit, [1])
  assert.equal(calls.spawn.length, 0)
  assert.ok(calls.stderr.some((s) => s.includes('VIMEO_MCP_DATA')))
})

test('main aborts with exit 1 when the server is not installed yet, before token resolution', async () => {
  const dataDir = tempDir('vimeo-launcher-empty-')
  let execOpCalled = false
  const { calls, deps } = harness(
    { VIMEO_MCP_DATA: dataDir, VIMEO_TOKEN_OP_REF: 'op://V/Item/token' },
    { execOp: async () => { execOpCalled = true; return 'x' } }
  )
  await main(deps)
  assert.deepEqual(calls.exit, [1])
  assert.equal(calls.spawn.length, 0)
  assert.equal(execOpCalled, false, 'never burn a 1Password read for a missing server')
  assert.ok(calls.stderr.some((s) => s.includes('not installed')))
})

test('main reports a launcher-prefixed named error and exits 1 when no token is configured', async () => {
  const dataDir = tempServerDir()
  const { calls, deps } = harness(
    { VIMEO_MCP_DATA: dataDir },
    { readConfigFile: () => null }
  )
  await main(deps)
  assert.deepEqual(calls.exit, [1])
  assert.equal(calls.spawn.length, 0)
  const msg = calls.stderr.join('')
  assert.ok(msg.startsWith('vimeo-mcp launcher: '))
  assert.ok(msg.includes('no Vimeo access token found'))
})

test('main propagates the child exit code and reports child spawn errors', async () => {
  const dataDir = tempServerDir()
  const first = harness({ VIMEO_MCP_DATA: dataDir, VIMEO_ACCESS_TOKEN: 't' })
  await main(first.deps)
  first.child.emit('exit', 3)
  assert.deepEqual(first.calls.exit, [3])
  first.child.emit('exit', null)

  const second = harness({ VIMEO_MCP_DATA: dataDir, VIMEO_ACCESS_TOKEN: 't' })
  await main(second.deps)
  second.child.emit('error', new Error('ENOENT node'))
  assert.deepEqual(second.calls.exit, [1])
  assert.ok(second.calls.stderr.some((s) => s.includes('failed to start server')))
})

// These two use Mac paths and file modes. The Windows lookup has its own tests.
const macOnly = { skip: process.platform === 'win32' }

test('findOp finds an executable op on PATH ahead of the fallback locations', macOnly, () => {
  const dir = tempDir('vimeo-findop-')
  const opPath = join(dir, 'op')
  writeFileSync(opPath, '#!/bin/sh\n')
  chmodSync(opPath, 0o755)
  assert.equal(findOp({ PATH: dir }, { platform: 'darwin' }), opPath)
})

test('findOp returns null when nothing on PATH or the fallbacks is an executable file', macOnly, () => {
  const probed = []
  const statSync = (p) => { probed.push(p); throw new Error('ENOENT') }
  const r = findOp({ PATH: '/nowhere-a:/nowhere-b' }, { platform: 'darwin', statSync })
  assert.equal(r, null)
  assert.ok(probed.includes('/nowhere-a/op'))
  assert.ok(probed.includes('/opt/homebrew/bin/op'))
  assert.ok(probed.includes('/usr/local/bin/op'))
})

test('makeExecOp rejects a non-op:// ref without ever looking for the CLI', async () => {
  let looked = false
  const execOp = makeExecOp({}, { findOp: () => { looked = true; return '/bin/op' } })
  await assert.rejects(
    () => execOp('not-a-ref'),
    (e) => e.message.includes('must start with op://')
  )
  assert.equal(looked, false)
})

test('makeExecOp rejects with an install hint when op is not found', async () => {
  const execOp = makeExecOp({}, { findOp: () => null, platform: 'darwin' })
  await assert.rejects(
    () => execOp('op://V/I/f'),
    (e) => e.message.includes('op) not found') && e.message.includes('brew install 1password-cli')
  )
})

test('makeExecOp passes the opReadArgs argv including --account and resolves stdout', async () => {
  const seen = []
  const execFile = (cmd, args, opts, cb) => { seen.push({ cmd, args, opts }); cb(null, 'tok-out\n', '') }
  const execOp = makeExecOp(
    { VIMEO_OP_ACCOUNT: 'idd.1password.com' },
    { execFile, findOp: () => '/fake/op' }
  )
  const out = await execOp('op://V/I/f')
  assert.equal(out, 'tok-out\n')
  assert.equal(seen[0].cmd, '/fake/op')
  assert.deepEqual(seen[0].args, ['--account', 'idd.1password.com', 'read', '--no-newline', '--', 'op://V/I/f'])
  assert.equal(seen[0].opts.timeout, OP_TIMEOUT_MS)
})

test('makeExecOp maps a killed exec to the timeout message and other failures to op read failed', async () => {
  const killedExec = (cmd, args, opts, cb) => cb(Object.assign(new Error('killed'), { killed: true }), '', '')
  await assert.rejects(
    () => makeExecOp({}, { execFile: killedExec, findOp: () => '/fake/op', timeoutMs: 5000 })('op://V/I/f'),
    (e) => e.message.includes('timed out after 5s') && e.message.includes('op://V/I/f')
  )
  const failingExec = (cmd, args, opts, cb) => cb(new Error('exit 1'), '', '  vault is locked  ')
  await assert.rejects(
    () => makeExecOp({}, { execFile: failingExec, findOp: () => '/fake/op' })('op://V/I/f'),
    (e) => e.message.includes('op read failed for op://V/I/f') && e.message.includes('vault is locked')
  )
})

test('makeReadConfigFile returns null when the config file does not exist', () => {
  const cfgHome = tempDir('vimeo-cfg-none-')
  const read = makeReadConfigFile({ XDG_CONFIG_HOME: cfgHome }, { stderrWrite: () => {} })
  assert.equal(read(), null)
})

test('makeReadConfigFile parses the file and reports malformed lines by number', () => {
  const cfgHome = tempDir('vimeo-cfg-')
  const dir = join(cfgHome, 'vimeo-plugin')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'config.toml')
  writeFileSync(file, 'access_token = "abc123"\nop_ref = op://V/I/f # bad bare comment\n')
  chmodSync(file, 0o600)
  const warnings = []
  const read = makeReadConfigFile({ XDG_CONFIG_HOME: cfgHome }, { stderrWrite: (s) => warnings.push(s) })
  assert.deepEqual(read(), { access_token: 'abc123' })
  assert.ok(warnings.some((s) => s.includes('line 2 ignored')))
})

test('makeReadConfigFile warns about group-or-other-accessible permissions', () => {
  const cfgHome = tempDir('vimeo-cfg-perm-')
  const dir = join(cfgHome, 'vimeo-plugin')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'config.toml')
  writeFileSync(file, 'access_token = "abc123"\n')
  chmodSync(file, 0o644)
  const warnings = []
  const read = makeReadConfigFile(
    { XDG_CONFIG_HOME: cfgHome },
    { stderrWrite: (s) => warnings.push(s), platform: 'darwin' }
  )
  assert.deepEqual(read(), { access_token: 'abc123' })
  assert.ok(warnings.some((s) => s.includes('chmod 600')))
})

// Regression guard for the direct-invocation check - the host spawns
// node ${CLAUDE_PLUGIN_ROOT}/scripts/run-mcp.mjs, and CLAUDE_PLUGIN_ROOT
// may sit behind a symlink (a common local-plugin-dev layout). The ESM
// loader resolves import.meta.url to the realpath while argv keeps the
// literal path, so a raw URL comparison would silently skip main() and
// exit 0 with no output - the worst possible failure shape. Spawning the
// real script through a symlink and asserting the launcher's own named
// error proves main() ran.
test('a symlinked entry path still runs main (real subprocess)', () => {
  const launcherPath = fileURLToPath(new URL('../../../scripts/run-mcp.mjs', import.meta.url))
  const dir = tempDir('vimeo-symlink-')
  const link = join(dir, 'run-mcp-linked.mjs')
  symlinkSync(launcherPath, link)
  const r = spawnSync(process.execPath, [link], {
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
    timeout: 15000
  })
  assert.equal(r.status, 1)
  assert.ok(r.stderr.includes('VIMEO_MCP_DATA is not set'), `stderr was: ${r.stderr}`)
})

test('makeReadConfigFile turns a non-ENOENT read error into a named hard failure', () => {
  const read = makeReadConfigFile({ XDG_CONFIG_HOME: '/x' }, {
    readFileSync: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) },
    stderrWrite: () => {}
  })
  assert.throws(
    () => read(),
    (e) => e.message.includes('cannot be read (EACCES)') && e.message.includes('/x/vimeo-plugin/config.toml')
  )
})
