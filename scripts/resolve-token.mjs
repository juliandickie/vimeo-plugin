// Resolves the Vimeo access token for the MCP server launcher.
// Node built-ins only - this file runs from the plugin root where no
// dependencies are installed. Side effects (op CLI, config file reads)
// are injected so the chain is unit-testable.

export function configPath (env, homedir) {
  const base = (env.XDG_CONFIG_HOME || '').trim() || `${homedir}/.config`
  return `${base}/vimeo-plugin/config.toml`
}

export function parseConfigLines (text) {
  const out = {}
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    const m = line.match(/^(access_token|op_ref)\s*=\s*"?([^"]*?)"?\s*$/)
    if (m && m[2]) out[m[1]] = m[2]
  }
  return out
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
  if (envToken) return { token: envToken, source: 'env' }
  tried.push('VIMEO_ACCESS_TOKEN env (empty)')

  const envRef = (env.VIMEO_TOKEN_OP_REF || '').trim()
  if (envRef) {
    return { token: await opToken(ctx.execOp, envRef), source: '1password' }
  }
  tried.push('VIMEO_TOKEN_OP_REF env (unset)')

  const cfg = ctx.readConfigFile()
  if (cfg && cfg.access_token) {
    return { token: cfg.access_token, source: 'config-file' }
  }
  if (cfg && cfg.op_ref) {
    return { token: await opToken(ctx.execOp, cfg.op_ref), source: 'config-file-op' }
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
