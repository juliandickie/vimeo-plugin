// Resolves the Vimeo access token for the MCP server launcher.
// Node built-ins only - this file runs from the plugin root where no
// dependencies are installed. Side effects (op CLI, config file reads)
// are injected so the chain is unit-testable.

const isPlaceholder = (v) => /^\$\{[^}]*\}$/.test(v)

export function configPath (env, homedir) {
  const base = (env.XDG_CONFIG_HOME || '').trim() || `${homedir}/.config`
  return `${base}/vimeo-plugin/config.toml`
}

export function parseConfigLines (text) {
  const out = {}
  for (const raw of String(text).split('\n')) {
    const quoted = raw.match(/^\s*(access_token|op_ref)\s*=\s*"([^"]*)"\s*(?:#.*)?$/)
    if (quoted) {
      const value = quoted[2].trim()
      if (value) out[quoted[1]] = value
      continue
    }
    const quotedSingle = raw.match(/^\s*(access_token|op_ref)\s*=\s*'([^']*)'\s*(?:#.*)?$/)
    if (quotedSingle) {
      const value = quotedSingle[2].trim()
      if (value) out[quotedSingle[1]] = value
      continue
    }
    const line = raw.replace(/#.*$/, '').trim()
    const bare = line.match(/^(access_token|op_ref)\s*=\s*(.+?)\s*$/)
    if (bare && bare[2] && !bare[2].includes('"') && !bare[2].includes("'")) out[bare[1]] = bare[2]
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
  if (envToken && !isPlaceholder(envToken)) return { token: envToken, source: 'env' }
  tried.push('VIMEO_ACCESS_TOKEN env (empty or unexpanded placeholder)')

  const envRef = (env.VIMEO_TOKEN_OP_REF || '').trim()
  if (envRef && !isPlaceholder(envRef)) {
    return { token: await opToken(ctx.execOp, envRef), source: '1password' }
  }
  tried.push('VIMEO_TOKEN_OP_REF env (unset or unexpanded placeholder)')

  const cfg = ctx.readConfigFile()
  const fileToken = cfg ? String(cfg.access_token || '').trim() : ''
  const fileRef = cfg ? String(cfg.op_ref || '').trim() : ''
  if (cfg && fileToken) {
    return { token: fileToken, source: 'config-file' }
  }
  if (cfg && fileRef) {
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
