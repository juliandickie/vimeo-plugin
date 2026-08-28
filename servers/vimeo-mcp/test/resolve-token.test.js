import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveToken, parseConfigLines, configPath, opReadArgs } from '../../../scripts/resolve-token.mjs'

function ctx (overrides = {}) {
  return Object.assign({
    env: {},
    execOp: async () => { throw new Error('execOp should not be called') },
    readConfigFile: () => null
  }, overrides)
}

test('env token wins untouched and short-circuits', async () => {
  const r = await resolveToken(ctx({ env: { VIMEO_ACCESS_TOKEN: ' tok123 ' } }))
  assert.deepEqual(r, { token: 'tok123', source: 'env' })
})

test('op ref from env resolves via execOp', async () => {
  const calls = []
  const r = await resolveToken(ctx({
    env: { VIMEO_TOKEN_OP_REF: 'op://iDD/Vimeo API/credential' },
    execOp: async (ref) => { calls.push(ref); return 'optok\n' }
  }))
  assert.deepEqual(r, { token: 'optok', source: '1password' })
  assert.deepEqual(calls, ['op://iDD/Vimeo API/credential'])
})

test('a set op ref that errors is a hard failure, not a fallthrough', async () => {
  await assert.rejects(
    () => resolveToken(ctx({
      env: { VIMEO_TOKEN_OP_REF: 'op://iDD/Vimeo API/credential' },
      execOp: async () => { throw new Error('op exited 1') },
      readConfigFile: () => ({ access_token: 'should-not-be-reached' })
    })),
    (e) => e.message.includes('op exited 1')
  )
})

test('a set op ref returning empty output is a hard failure naming the ref', async () => {
  await assert.rejects(
    () => resolveToken(ctx({
      env: { VIMEO_TOKEN_OP_REF: 'op://iDD/Vimeo API/credential' },
      execOp: async () => '  \n'
    })),
    (e) => e.message.includes('op://iDD/Vimeo API/credential') && e.message.includes('empty')
  )
})

test('config file access_token is used when env is empty', async () => {
  const r = await resolveToken(ctx({
    readConfigFile: () => ({ access_token: 'filetok' })
  }))
  assert.deepEqual(r, { token: 'filetok', source: 'config-file' })
})

test('config file op_ref resolves via execOp with the ref passed through', async () => {
  const calls = []
  const r = await resolveToken(ctx({
    readConfigFile: () => ({ op_ref: 'op://Personal/Vimeo/token' }),
    execOp: async (ref) => { calls.push(ref); return 'cfgoptok' }
  }))
  assert.deepEqual(r, { token: 'cfgoptok', source: 'config-file-op' })
  assert.deepEqual(calls, ['op://Personal/Vimeo/token'])
})

test('nothing configured throws with a tried list', async () => {
  await assert.rejects(
    () => resolveToken(ctx()),
    (e) => Array.isArray(e.tried) && e.tried.length === 3 &&
      e.message.includes('VIMEO_ACCESS_TOKEN') &&
      e.message.includes('VIMEO_TOKEN_OP_REF') &&
      e.message.includes('config.toml')
  )
})

test('parseConfigLines reads quoted and bare values and ignores comments', () => {
  const parsed = parseConfigLines([
    '# Vimeo plugin token config',
    'access_token = "abc123"',
    'op_ref = op://V/I/f',
    'unknown_key = "ignored"'
  ].join('\n'))
  assert.deepEqual(parsed, { access_token: 'abc123', op_ref: 'op://V/I/f' })
})

test('parseConfigLines returns empty object for unrelated content', () => {
  assert.deepEqual(parseConfigLines('just prose\n'), {})
})

test('configPath honors XDG_CONFIG_HOME and falls back to ~/.config', () => {
  assert.equal(configPath({ XDG_CONFIG_HOME: '/x/cfg' }, '/Users/u'), '/x/cfg/vimeo-plugin/config.toml')
  assert.equal(configPath({}, '/Users/u'), '/Users/u/.config/vimeo-plugin/config.toml')
})

test('a config-file op_ref that errors is a hard failure, not a fallthrough', async () => {
  await assert.rejects(
    () => resolveToken(ctx({
      readConfigFile: () => ({ op_ref: 'op://V/broken/f' }),
      execOp: async () => { throw new Error('op exited 1') }
    })),
    (e) => e.message.includes('op exited 1') && !Array.isArray(e.tried)
  )
})

test('quoted values keep # and internal spaces, and are trimmed', () => {
  const parsed = parseConfigLines([
    'op_ref = "op://iDD/Vimeo API #2/credential"  # trailing comment',
    'access_token = "  padded  "'
  ].join('\n'))
  assert.deepEqual(parsed, { op_ref: 'op://iDD/Vimeo API #2/credential', access_token: 'padded' })
})

test('a bare value containing # is rejected whole and reported, never truncated', () => {
  const skipped = []
  assert.deepEqual(parseConfigLines('op_ref = op://iDD/Vimeo API #2/credential\n', skipped), {})
  assert.deepEqual(skipped, [1])
  assert.deepEqual(parseConfigLines('op_ref = op://V/I/f   # note\n'), {})
})

test('duplicate keys - the last valid line wins and an empty quoted value clears', () => {
  assert.deepEqual(
    parseConfigLines('access_token = "first"\naccess_token = "second"\n'),
    { access_token: 'second' }
  )
  assert.deepEqual(parseConfigLines('access_token = "first"\naccess_token = ""\n'), {})
})

test('a malformed later duplicate keeps the earlier value but is reported as skipped', () => {
  const skipped = []
  const parsed = parseConfigLines('access_token = "first"\naccess_token = ab"cd\n', skipped)
  assert.deepEqual(parsed, { access_token: 'first' })
  assert.deepEqual(skipped, [2])
})

test('a literal placeholder in config-file values is treated as absent', async () => {
  await assert.rejects(
    () => resolveToken(ctx({ readConfigFile: () => ({ access_token: '${user_config.vimeo_access_token}' }) })),
    (e) => Array.isArray(e.tried)
  )
  const r = await resolveToken(ctx({
    readConfigFile: () => ({ access_token: '${user_config.vimeo_access_token}', op_ref: 'op://V/I/f' }),
    execOp: async () => 'optok'
  }))
  assert.deepEqual(r, { token: 'optok', source: 'config-file-op' })
})

test('a stray or unterminated quote yields no value, never a spliced one', () => {
  assert.deepEqual(parseConfigLines('access_token = "abc123\n'), {})
  assert.deepEqual(parseConfigLines('access_token = abc123"\n'), {})
  assert.deepEqual(parseConfigLines('op_ref = "op://V/I/f # x\n'), {})
})

test('a literal unexpanded user_config placeholder in the token env is treated as absent', async () => {
  const r = await resolveToken(ctx({
    env: { VIMEO_ACCESS_TOKEN: '${user_config.vimeo_access_token}' },
    readConfigFile: () => ({ access_token: 'filetok' })
  }))
  assert.deepEqual(r, { token: 'filetok', source: 'config-file' })
})

test('a literal unexpanded placeholder in the op ref env is treated as absent', async () => {
  const r = await resolveToken(ctx({
    env: { VIMEO_TOKEN_OP_REF: '${user_config.vimeo_token_op_ref}' },
    readConfigFile: () => ({ access_token: 'filetok' })
  }))
  assert.deepEqual(r, { token: 'filetok', source: 'config-file' })
})

test('single-quoted values parse like double-quoted, protecting # and trimming', () => {
  const parsed = parseConfigLines("op_ref = 'op://iDD/Vimeo API #2/credential'  # c\naccess_token = ' padded '\n")
  assert.deepEqual(parsed, { op_ref: 'op://iDD/Vimeo API #2/credential', access_token: 'padded' })
})

test('a stray single quote in a bare value yields no value', () => {
  assert.deepEqual(parseConfigLines("access_token = 'abc123\n"), {})
  assert.deepEqual(parseConfigLines("access_token = abc123'\n"), {})
})

test('a readConfigFile that throws propagates as a hard failure', async () => {
  await assert.rejects(
    () => resolveToken(ctx({ readConfigFile: () => { throw new Error('config file at /x exists but cannot be read (EACCES)') } })),
    (e) => e.message.includes('EACCES') && !Array.isArray(e.tried)
  )
})

test('opReadArgs adds --account when VIMEO_OP_ACCOUNT is set', () => {
  assert.deepEqual(
    opReadArgs({ VIMEO_OP_ACCOUNT: 'idd.1password.com' }, 'op://V/I/f'),
    ['--account', 'idd.1password.com', 'read', '--no-newline', '--', 'op://V/I/f']
  )
})

test('opReadArgs omits --account when unset, empty, or a literal placeholder', () => {
  assert.deepEqual(opReadArgs({}, 'op://V/I/f'), ['read', '--no-newline', '--', 'op://V/I/f'])
  assert.deepEqual(opReadArgs({ VIMEO_OP_ACCOUNT: '  ' }, 'op://V/I/f'), ['read', '--no-newline', '--', 'op://V/I/f'])
  assert.deepEqual(
    opReadArgs({ VIMEO_OP_ACCOUNT: '${user_config.vimeo_op_account}' }, 'op://V/I/f'),
    ['read', '--no-newline', '--', 'op://V/I/f']
  )
})
