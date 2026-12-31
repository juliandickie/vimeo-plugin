// Faults found in the 1 January 2027 review. Each test failed before its fix.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callTool } from '../index.js'
import { makeTools } from '../lib/tools.js'
import { VimeoClient } from '../lib/vimeo-client.js'
import { main } from '../../../scripts/run-mcp.mjs'

const root = join(import.meta.dirname, '..', '..', '..')
const captions = { videoId: '1', type: 'captions', language: 'en' }

// A Vimeo that keeps its text tracks, and fails where it is told to.
function vimeo ({ fail = {}, onFail = () => {} } = {}) {
  const v = { tracks: [{ uri: '/videos/1/texttracks/9', language: 'en', type: 'captions' }], sent: [] }
  const api = {
    request (o, cb) {
      v.sent.push(`${o.method} ${o.path}`)
      if (fail[o.method]) { const status = fail[o.method]; onFail(); return cb(new Error('busy'), null, status, {}) }
      if (o.method === 'GET') return cb(null, { data: v.tracks, total: v.tracks.length }, 200, {})
      if (o.method === 'DELETE') { v.tracks = []; return cb(null, '', 204, {}) }
      cb(null, { uri: '/videos/1/texttracks/10', link: 'https://captions.cloud.vimeo.com/x' }, 201, {})
    },
    replace (f, uri, p, done) { v.sent.push('replace'); done(uri) },
    upload (f, p, done) { v.sent.push('upload'); done('/videos/2') }
  }
  v.tools = makeTools(new VimeoClient({ accessToken: 't' }, () => api), { retries: 1, backoffMs: 0 })
  return v
}

test('empty captions never delete the captions that are there', async () => {
  for (const contents of ['', '  \n', undefined]) {
    const v = vimeo()
    const r = await v.tools.vimeo_upsert_texttrack({ ...captions, contents })
    assert.equal(r.error.code, 'invalid_input')
    assert.equal(v.tracks.length, 1)
  }
})

test('a caption upload that fails after the old track went says that the video has none', async () => {
  const r = await vimeo({ fail: { POST: 503 } }).tools.vimeo_upsert_texttrack({ ...captions, contents: 'WEBVTT' })
  assert.equal(r.ok, false)
  assert.match(r.error.message, /old en captions were deleted.*has none now/)
  const untouched = await vimeo({ fail: { DELETE: 503 } }).tools.vimeo_upsert_texttrack({ ...captions, contents: 'WEBVTT' })
  assert.doesNotMatch(untouched.error.message, /were deleted/)
})

test('a caption upload that works on the second try still says that it replaced the old one', async () => {
  const fail = { POST: 503 }
  const v = vimeo({ fail, onFail: () => { delete fail.POST } })
  const r = await v.tools.vimeo_upsert_texttrack({ ...captions, contents: 'WEBVTT' })
  assert.deepEqual([r.ok, r.data?.action], [true, 'replace'])
})

test('a missing or empty file is refused before Vimeo is told of a new version', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vimeo-'))
  writeFileSync(join(dir, 'empty.mp4'), '')
  for (const filePath of [join(dir, 'no.mp4'), join(dir, 'empty.mp4'), dir]) {
    const v = vimeo()
    for (const r of [await v.tools.vimeo_replace_source({ videoUri: '/videos/1', filePath }), await v.tools.vimeo_upload_video({ filePath, name: 'x' })]) {
      assert.equal(r.error.code, 'invalid_input')
    }
    assert.deepEqual(v.sent, [])
  }
})

test('an argument that a tool does not know is refused, not ignored', async () => {
  const v = vimeo()
  const wrong = await callTool(v.tools, 'vimeo_update_video_metadata', { videoId: '1', title: 'New' })
  assert.equal(wrong.isError, true)
  assert.match(wrong.content[0].text, /title.*videoId, name, description/)
  const missing = await callTool(v.tools, 'vimeo_replace_source', { videoUri: '/videos/1' })
  assert.match(missing.content[0].text, /filePath is required/)
  assert.equal((await v.tools.vimeo_update_video_metadata({ videoId: '1' })).error.code, 'invalid_input')
  assert.deepEqual(v.sent, [])
})

test('a list that Vimeo cut short is an error, because a hidden track would be made twice', async () => {
  const short = { request: (o, cb) => { assert.match(o.path, /per_page=100/); cb(null, { data: [{ uri: 'a' }], total: 2 }, 200, {}) } }
  const client = new VimeoClient({ accessToken: 't' }, () => short)
  await assert.rejects(client.listTextTracks('1'), /1 of 2/)
  await assert.rejects(client.listVersions('1'), /1 of 2/)
})

test('the launcher passes signals on, and does not report a killed server as a clean end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vimeo-'))
  mkdirSync(join(dir, 'vimeo-mcp')); writeFileSync(join(dir, 'vimeo-mcp', 'index.js'), '')
  const child = new EventEmitter(); const killed = []; const exits = []; let signal
  child.kill = (s) => killed.push(s)
  await main({
    env: { VIMEO_MCP_DATA: dir, VIMEO_ACCESS_TOKEN: 't' }, spawn: () => child, stderrWrite () {}, exit: (c) => exits.push(c), onSignal: (f) => { signal = f }
  })
  signal('SIGTERM')
  child.emit('exit', null, 'SIGKILL')
  assert.deepEqual([killed, exits], [['SIGTERM'], [137]])
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']; const before = signals.map((s) => process.listeners(s))
  await main({ env: { VIMEO_MCP_DATA: dir, VIMEO_ACCESS_TOKEN: 't' }, spawn: () => child, stderrWrite () {}, exit () {} })
  signals.forEach((s, i) => {
    const added = process.listeners(s).filter((f) => !before[i].includes(f))
    assert.equal(added.length, 1, s)
    process.off(s, added[0])
  })
})

test('the install hook lets one session install at a time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vimeo-')); const bin = join(dir, 'bin'); const lock = join(dir, 'data', '.install.lock')
  mkdirSync(bin); mkdirSync(lock, { recursive: true })
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nmkdir -p node_modules\necho ran >> "${dir}/npm.log"\n`); chmodSync(join(bin, 'npm'), 0o755)
  const run = () => spawnSync('bash', [join(root, 'scripts', 'install-deps.sh')], { env: { PATH: `${bin}:${process.env.PATH}`, CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: join(dir, 'data') } }).status
  assert.equal(run(), 0)
  assert.equal(existsSync(join(dir, 'npm.log')), false)
  const old = new Date(Date.now() - 11 * 60 * 1000)
  utimesSync(lock, old, old) // left by a session that was killed
  assert.equal(run(), 0)
  assert.equal(existsSync(join(dir, 'npm.log')), true)
  assert.equal(existsSync(lock), false)
})
