#!/usr/bin/env node
// Launcher for the Vimeo MCP server.
//
// WHY this file exists: .mcp.json args interpolation guarantees ${CLAUDE_PLUGIN_ROOT}
// but NOT ${CLAUDE_PLUGIN_DATA}. The data dir (where node_modules live) is only safe
// to use in the env block. So this tiny launcher - which needs NO third-party deps -
// lives in the plugin root and reads VIMEO_MCP_DATA from env, then spawns the real
// server from the data dir where @modelcontextprotocol/sdk and @vimeo/vimeo are installed.
//
// It also resolves the Vimeo access token through the chain (env, 1Password, config
// file) before spawning, so the server always receives VIMEO_ACCESS_TOKEN directly.
//
// The helper factories (findOp, makeExecOp, makeReadConfigFile) live in
// resolve-token.mjs so they are unit-testable; main() takes its side effects
// (spawn, exit, stderr, existsSync) as injectable deps for the same reason.
// The security-critical contract a test must be able to assert - the child
// env receives the resolved token as VIMEO_ACCESS_TOKEN, and the token never
// appears in argv.

import { spawn as realSpawn } from 'node:child_process'
import { existsSync as realExistsSync, realpathSync } from 'node:fs'
import { constants } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { makeExecOp, makeReadConfigFile, resolveToken } from './resolve-token.mjs'

export async function main (deps = {}) {
  const env = deps.env || process.env
  const spawn = deps.spawn || realSpawn
  const existsSync = deps.existsSync || realExistsSync
  const stderrWrite = deps.stderrWrite || ((s) => process.stderr.write(s))
  const exit = deps.exit || process.exit
  const nodePath = deps.execPath || process.execPath

  const dataDir = env.VIMEO_MCP_DATA
  if (!dataDir) {
    stderrWrite(
      'vimeo-mcp launcher: VIMEO_MCP_DATA is not set. ' +
      'The host should inject it via the .mcp.json env block. ' +
      'Cannot locate the server - aborting.\n'
    )
    return exit(1)
  }

  const serverPath = join(dataDir, 'vimeo-mcp', 'index.js')
  // Cheap check BEFORE token resolution, which can pop an interactive
  // 1Password approval - never burn a biometric prompt for a missing server.
  if (!existsSync(serverPath)) {
    stderrWrite(
      `vimeo-mcp launcher: server not installed at ${serverPath} yet. ` +
      'The SessionStart hook installs it - if this session just started, ' +
      'let the hook finish and start a new session.\n'
    )
    return exit(1)
  }

  let resolved
  try {
    resolved = await resolveToken({
      env,
      execOp: deps.execOp || makeExecOp(env),
      readConfigFile: deps.readConfigFile || makeReadConfigFile(env, { stderrWrite })
    })
  } catch (e) {
    stderrWrite(`vimeo-mcp launcher: ${e.message}\n`)
    return exit(1)
  }
  if (resolved.source !== 'env') {
    stderrWrite(`vimeo-mcp launcher: Vimeo token resolved from ${resolved.source}.\n`)
  }

  const child = spawn(nodePath, [serverPath], {
    stdio: 'inherit',
    env: { ...env, VIMEO_ACCESS_TOKEN: resolved.token }
  })

  child.on('error', (e) => {
    stderrWrite(`vimeo-mcp launcher: failed to start server at ${serverPath}: ${e.message}\n`)
    exit(1)
  })

  // Signals are not passed on. The server ends by itself when its stdin closes, after it has
  // finished an upload, and a replace that is cut off leaves an unfinished version on a live video.

  // A killed server has no exit code. 0 would read as a clean end.
  child.on('exit', (code, signal) => {
    exit(code ?? 128 + (constants.signals[signal] ?? 0))
  })

  return child
}

// Run main() only when this file is the process entry point, never on a test
// import. The raw argv comparison misses a symlinked entry path (the ESM
// loader resolves import.meta.url to the realpath while argv keeps the
// literal path), so fall back to comparing realpaths - a symlinked
// CLAUDE_PLUGIN_ROOT must still launch the server, and a silent no-op exit
// would be the worst possible failure shape here.
function isProcessEntry () {
  const entry = process.argv[1]
  if (!entry) return false
  if (import.meta.url === pathToFileURL(entry).href) return true
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href
  } catch {
    return false
  }
}

if (isProcessEntry()) {
  await main()
}
