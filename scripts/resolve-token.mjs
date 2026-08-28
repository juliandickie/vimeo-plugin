// Resolves the Vimeo access token for the MCP server launcher.
// Node built-ins only - this file runs from the plugin root where no
// dependencies are installed. Side effects (op CLI, config file reads)
// are injected so the chain is unit-testable. The launcher-side factories
// (findOp, makeExecOp, makeReadConfigFile) live here too, with their own
// side effects injectable, so run-mcp.mjs stays a thin spawning shell.

import { execFile as realExecFile } from 'node:child_process'
import { readFileSync as realReadFileSync, statSync as realStatSync } from 'node:fs'
import { homedir as realHomedir } from 'node:os'
import { delimiter, join } from 'node:path'

const isPlaceholder = (v) => /^\$\{[^}]*\}$/.test(v)

// Kept well below the MCP host's own server-startup deadline (~30-60s), so a
// hung op read (locked vault, unanswered approval prompt) surfaces as OUR
// named error instead of the host's generic connection failure.
export const OP_TIMEOUT_MS = 25000

export function configPath (env, homedir) {
  const base = (env.XDG_CONFIG_HOME || '').trim() || `${homedir}/.config`
  return `${base}/vimeo-plugin/config.toml`
}

// Parses the tiny config format. Keys are last-line-wins: a later valid line
// overrides an earlier one, and an empty quoted value ("") clears the key.
// A line whose bare (unquoted) value contains #, ", or ' is rejected whole -
// never truncated or spliced - and its 1-indexed line number is pushed onto
// the optional `skipped` array so the caller can say which line was ignored.
export function parseConfigLines (text, skipped) {
  const out = {}
  const lines = String(text).split('\n')
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const quoted = raw.match(/^\s*(access_token|op_ref)\s*=\s*"([^"]*)"\s*(?:#.*)?$/)
    if (quoted) {
      const value = quoted[2].trim()
      if (value) out[quoted[1]] = value
      else delete out[quoted[1]]
      continue
    }
    const quotedSingle = raw.match(/^\s*(access_token|op_ref)\s*=\s*'([^']*)'\s*(?:#.*)?$/)
    if (quotedSingle) {
      const value = quotedSingle[2].trim()
      if (value) out[quotedSingle[1]] = value
      else delete out[quotedSingle[1]]
      continue
    }
    const bare = raw.trim().match(/^(access_token|op_ref)\s*=\s*(.+?)\s*$/)
    if (bare) {
      if (/["'#]/.test(bare[2])) {
        if (skipped) skipped.push(i + 1)
        continue
      }
      out[bare[1]] = bare[2]
    }
  }
  return out
}

// Builds the op argv for reading a secret reference. When VIMEO_OP_ACCOUNT
// is set (and is not a literal unexpanded placeholder), the account flag is
// included - required when the op CLI is signed in to multiple accounts,
// which otherwise fails every read with "multiple accounts found".
export function opReadArgs (env, ref) {
  const account = ((env || {}).VIMEO_OP_ACCOUNT || '').trim()
  const base = ['read', '--no-newline', '--', ref]
  if (account && !isPlaceholder(account)) {
    return ['--account', account, ...base]
  }
  return base
}

function isExecutableFile (p, statSync, isWindows) {
  try {
    const st = statSync(p)
    if (!st.isFile()) return false
    return isWindows || (st.mode & 0o111) !== 0
  } catch {
    return false
  }
}

// Locates the 1Password CLI on PATH (plus the common Homebrew locations on
// macOS and Linux, which GUI-launched hosts often omit from PATH).
export function findOp (env, deps = {}) {
  const platform = deps.platform || process.platform
  const statSync = deps.statSync || realStatSync
  const isWindows = platform === 'win32'
  const names = isWindows
    ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
        .map((ext) => 'op' + ext.toLowerCase()).concat(['op'])
    : ['op']
  const dirs = (env.PATH || '').split(delimiter).filter(Boolean)
  const candidates = []
  for (const d of dirs) {
    for (const n of names) candidates.push(join(d, n))
  }
  if (!isWindows) candidates.push('/opt/homebrew/bin/op', '/usr/local/bin/op')
  for (const p of candidates) {
    if (isExecutableFile(p, statSync, isWindows)) return p
  }
  return null
}

// Builds the execOp function the resolver chain uses - validates the ref
// shape, locates op, and maps timeouts and failures to named errors.
export function makeExecOp (env, deps = {}) {
  const execFile = deps.execFile || realExecFile
  const findOpImpl = deps.findOp || ((e) => findOp(e, deps))
  const timeoutMs = deps.timeoutMs ?? OP_TIMEOUT_MS
  const platform = deps.platform || process.platform
  const isWindows = platform === 'win32'
  return (ref) => new Promise((resolve, reject) => {
    if (!/^op:\/\//.test(String(ref))) {
      return reject(new Error(
        `invalid 1Password secret reference "${String(ref).slice(0, 100)}" - it must start with op:// (check the configured value)`
      ))
    }
    const op = findOpImpl(env)
    if (!op) {
      const hint = isWindows
        ? 'install the 1Password CLI and make sure op is on PATH'
        : 'install it (brew install 1password-cli)'
      return reject(new Error(
        `1Password CLI (op) not found for secret reference ${ref} - ${hint}, or use another token method`
      ))
    }
    execFile(op, opReadArgs(env, ref), { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) {
        if (err.killed) {
          return reject(new Error(
            `op read timed out after ${timeoutMs / 1000}s for ${ref} - was a 1Password approval prompt waiting? Unlock 1Password, approve, and start a new session.`
          ))
        }
        const detail = String(stderr || '').trim() || String(err.message || '').trim() || 'unknown error'
        return reject(new Error(`op read failed for ${ref} - ${detail.slice(0, 300)}`))
      }
      resolve(stdout)
    })
  })
}

// Builds the readConfigFile function the resolver chain uses - reads and
// parses ~/.config/vimeo-plugin/config.toml, warns about loose permissions,
// and reports malformed lines by number through stderrWrite.
export function makeReadConfigFile (env, deps = {}) {
  const readFileSync = deps.readFileSync || realReadFileSync
  const statSync = deps.statSync || realStatSync
  const homedirFn = deps.homedir || realHomedir
  const stderrWrite = deps.stderrWrite || ((s) => process.stderr.write(s))
  const platform = deps.platform || process.platform
  const isWindows = platform === 'win32'
  return () => {
    const p = configPath(env, homedirFn())
    let text
    try {
      text = readFileSync(p, 'utf8')
    } catch (e) {
      if (e.code === 'ENOENT') return null
      throw new Error(`config file at ${p} exists but cannot be read (${e.code}) - fix its permissions or remove it`)
    }
    if (!isWindows) {
      try {
        const mode = statSync(p).mode & 0o777
        if (mode & 0o077) {
          stderrWrite(`vimeo-mcp launcher: ${p} is accessible by group or others - run chmod 600 on it.\n`)
        }
      } catch {}
    }
    const skipped = []
    const parsed = parseConfigLines(text, skipped)
    for (const n of skipped) {
      stderrWrite(`vimeo-mcp launcher: ${p} line ${n} ignored (malformed value - check its quoting).\n`)
    }
    return parsed
  }
}

async function opToken (execOp, ref) {
  const out = await execOp(ref)
  const token = String(out || '').trim()
  if (!token) {
    throw new Error(`1Password returned an empty value for ${ref}`)
  }
  return token
}

export async function resolveToken (ctx) {
  const env = ctx.env || {}
  const tried = []

  const envToken = (env.VIMEO_ACCESS_TOKEN || '').trim()
  if (envToken && !isPlaceholder(envToken)) return { token: envToken, source: 'env' }
  tried.push('VIMEO_ACCESS_TOKEN env (empty or unexpanded placeholder)')

  const envRef = (env.VIMEO_TOKEN_OP_REF || '').trim()
  if (envRef && !isPlaceholder(envRef)) {
    return { token: await opToken(ctx.execOp, envRef), source: '1password' }
  }
  tried.push('VIMEO_TOKEN_OP_REF env (unset or unexpanded placeholder)')

  const cfg = ctx.readConfigFile()
  const rawFileToken = cfg ? String(cfg.access_token || '').trim() : ''
  const fileToken = isPlaceholder(rawFileToken) ? '' : rawFileToken
  const rawFileRef = cfg ? String(cfg.op_ref || '').trim() : ''
  const fileRef = isPlaceholder(rawFileRef) ? '' : rawFileRef
  if (fileToken) {
    return { token: fileToken, source: 'config-file' }
  }
  if (fileRef) {
    return { token: await opToken(ctx.execOp, fileRef), source: 'config-file-op' }
  }
  tried.push(cfg
    ? 'config.toml (present but has neither access_token nor op_ref)'
    : 'config.toml (missing)')

  const err = new Error(
    'no Vimeo access token found. Tried - ' + tried.join(', ') +
    '. Configure one - see /vimeo:setup.'
  )
  err.tried = tried
  throw err
}
