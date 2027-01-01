// Faults found in the 1 January 2027 review. Each test failed before its fix.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callTool } from '../index.js'
import { makeTools } from '../lib/tools.js'
import { VimeoClient } from '../lib/vimeo-client.js'
import { main } from '../../../scripts/run-mcp.mjs'

const root = join(import.meta.dirname, '..', '..', '..')
const temp = mkdtempSync(join(tmpdir(), 'vimeo-'))
after(() => rmSync(temp, { recursive: true, force: true }))
const folder = () => mkdtempSync(join(temp, 'x-'))
const CUES = 'WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n'
const captions = { videoId: '1', type: 'captions', language: 'en', contents: CUES }
const track = (id, more) => ({ uri: `/videos/1/texttracks/${id}`, language: 'en', type: 'captions', name: `Track ${id}`, active: true, ...more })

// A Vimeo that keeps its text tracks. `fail` gives the statuses that the next calls of a method answer
// with. `lost` does the same after the work is done, like an answer that got lost.
function vimeo ({ tracks = [track(9)], fail = {}, lost = {} } = {}) {
  const v = { tracks: tracks.map((t) => ({ ...t })), sent: [], next: 10 }
  const find = (o) => v.tracks.find((t) => t.uri === o.path)
  const api = {
    request (o, cb) {
      v.sent.push(`${o.method} ${o.path}`)
      const status = fail[o.method]?.shift()
      if (status) return cb(new Error('busy'), null, status === 'none' ? undefined : status, {})
      const late = lost[o.method]?.shift()
      if (late) { const answer = cb; cb = () => answer(new Error('busy'), null, late, {}) }
      if (o.method === 'GET') return cb(null, { data: v.tracks.map((t) => ({ ...t })) }, 200, {})
      if (o.method === 'DELETE') { v.tracks = v.tracks.filter((t) => t !== find(o)); return cb(null, '', 204, {}) }
      if (o.method === 'PATCH') {
        assert.deepEqual(o.query, { active: true })
        for (const t of v.tracks) if (t.language === find(o).language && t.type === find(o).type) t.active = t === find(o)
        return cb(null, {}, 200, {})
      }
      if (o.method === 'PUT') {
        const t = v.tracks.find((t) => t.link === `https://${o.hostname}/${o.path}`)
        if (!/^\s*WEBVTT\b/.test(o.body) && !/\.srt$/i.test(t.name)) return cb(new Error('Unable to parse captions'), null, 400, {})
        t.contents = o.body
        return cb(null, {}, 200, {})
      }
      const fresh = track(v.next++, { active: true, ...o.query, link: `https://captions.cloud.vimeo.com/${v.next}` })
      v.tracks.push(fresh)
      cb(null, { ...fresh }, 201, {})
    },
    replace (f, uri, p, done, progress, failed) { v.sent.push(`replace ${uri} with ${f}`); v.upload ? v.upload(() => done(uri), failed) : done(uri) },
    upload (f, p, done, progress, failed) { v.sent.push('upload'); v.upload ? v.upload(() => done('/videos/2'), failed) : done('/videos/2') }
  }
  v.tools = makeTools(new VimeoClient({ accessToken: 't' }, () => api), { retries: 1, backoffMs: 0 })
  v.seen = () => v.tracks.filter((t) => t.active).map((t) => t.uri.split('/').pop())
  return v
}

test('text that is not captions never touches the captions that are there', async () => {
  for (const contents of ['', '  \n', undefined, 'WEBVTT', '/tmp/course/en.vtt', '<html>Sign in</html>', '<html><!-- Tag Manager --><title>Sign in</title></html>', 'Settings --> Captions', `<pre>${CUES}</pre>`, `Here are the captions:\n${CUES}`, 'WEBVTT\n\nno cues', 'WEBVTT\n\n00:01.000 --> 00:02.000\n\n00:02.000 --> 00:03.000\n', CUES.replaceAll('\n', '\r\r\n')]) {
    const v = vimeo()
    const r = await v.tools.vimeo_upsert_texttrack({ ...captions, contents })
    assert.equal(r.error.code, 'invalid_input')
    assert.deepEqual(v.sent, [])
  }
})

test('captions in either format are captions', async () => {
  for (const contents of ['1\n00:00:01,000 --> 00:00:02,000\nHi', '1\r\n00:00:01,000-->00:00:02,000\r\nHi', '\uFEFFWEBVTT\n\n00:01.000 --> 00:02.000\nHi',
    'WEBVTT - Lesson 1\nKind: captions\n\nNOTE made by hand\n\nintro\n01:00:01.000 --> 01:00:02.000 line:0\nHi', '00:00:01,000 --> 00:00:02,000\nHi', '\n1\n00:00:01,5 --> 00:00:02,5\nHi', 'WEBVTT\r\r00:01.000 --> 00:02.000\rHi']) {
    assert.equal((await vimeo().tools.vimeo_upsert_texttrack({ ...captions, contents })).ok, true, contents)
  }
})

test('a first track shows, and a given name is used', async () => {
  const v = vimeo({ tracks: [] })
  const r = await v.tools.vimeo_upsert_texttrack({ ...captions, name: 'English (CC)' })
  assert.deepEqual([r.data.action, r.data.note], ['create', undefined])
  assert.deepEqual(v.tracks.map((t) => [t.name, t.active, t.contents]), [['English (CC)', true, CUES]])
})

test('a first track whose answer got lost does not hide the captions of the next run', async () => {
  const v = vimeo({ tracks: [], lost: { POST: [503] } })
  assert.equal((await v.tools.vimeo_upsert_texttrack(captions)).ok, false)
  assert.equal((await v.tools.vimeo_upsert_texttrack(captions)).data.note, undefined)
  assert.deepEqual(v.tracks.map((t) => [t.active, t.contents]), [[true, CUES]])
})

test('new captions take over from the old ones, with their name', async () => {
  const v = vimeo()
  const r = await v.tools.vimeo_upsert_texttrack(captions)
  assert.deepEqual(r.data, { action: 'replace', trackUri: '/videos/1/texttracks/10', httpStatus: 200 })
  assert.deepEqual(v.tracks.map((t) => [t.uri, t.name, t.active, t.contents]), [['/videos/1/texttracks/10', 'Track 9', true, CUES]])
})

test('whatever fails on the way, the old captions are still there and showing', async () => {
  for (const [method, state] of [['POST', /may have made a new empty track/], ['PUT', /tracks on the video are as they were/], ['PATCH', /may not be showing/]]) {
    const v = vimeo({ fail: { [method]: [503, 503] } })
    const r = await v.tools.vimeo_upsert_texttrack(captions)
    assert.equal(r.ok, false, method)
    assert.deepEqual(v.seen(), ['9'], method)
    assert.match(r.error.message, state)
    assert.equal(v.tracks.length, method === 'PATCH' ? 2 : 1, method)
  }
  const v = vimeo({ fail: { PUT: [403], DELETE: [403] } }) // a token that may not delete
  const r = await v.tools.vimeo_upsert_texttrack(captions)
  assert.match(r.error.message, /track \/videos\/1\/texttracks\/10 may be empty, and the old one \(\/videos\/1\/texttracks\/9\) is still there/)
  assert.deepEqual(v.seen(), ['9'])
})

test('a new track is asked for once when nobody knows whether it was made', async () => {
  for (const [how, status] of [['fail', 503], ['lost', 503], ['fail', 302], ['fail', 'none']]) {
    const v = vimeo({ [how]: { POST: [status] } })
    const r = await v.tools.vimeo_upsert_texttrack(captions)
    assert.match(r.error.message, /may have made a new empty track/)
    assert.equal(v.sent.filter((s) => s.startsWith('POST')).length, 1)
    assert.deepEqual(v.seen(), ['9'])
  }
  for (const body of ['', {}]) {
    const odd = makeTools({ listTextTracks: async () => [track(9)], createTextTrack: async () => body }, { retries: 0 });
    const said = (await odd.vimeo_upsert_texttrack(captions)).error.message;
    assert.match(said, /may have made a new empty track/);
    assert.doesNotMatch(said, /undefined/);
  }
  const busy = vimeo({ fail: { POST: [429] } }) // a clear no
  assert.equal((await busy.tools.vimeo_upsert_texttrack({ ...captions, type: 'Captions' })).data.action, 'replace')
  assert.deepEqual(busy.seen(), ['10'])
})

test('a second try never makes a second track or removes another one', async () => {
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const v = vimeo({ tracks: [track(9), track(8, { name: 'English (SDH)', active: false })], fail: { [method]: [503] } })
    const r = await v.tools.vimeo_upsert_texttrack(captions)
    assert.deepEqual([r.ok, r.data?.action], [true, 'replace'], method)
    assert.deepEqual(v.tracks.map((t) => t.uri.split('/').pop()).sort(), ['10', '8'], method)
    assert.deepEqual(v.seen(), ['10'], method)
  }
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const v = vimeo({ lost: { [method]: [503] } })
    assert.equal((await v.tools.vimeo_upsert_texttrack(captions)).ok, true, method)
    assert.deepEqual([v.tracks.length, v.seen()], [1, ['10']], method)
    assert.equal(v.sent.filter((s) => s.startsWith('PUT')).length, method === 'PUT' ? 2 : 1)
  }
})

test('an old track that Vimeo will not remove is hidden, and the result says so', async () => {
  const v = vimeo({ fail: { DELETE: [403] } })
  const r = await v.tools.vimeo_upsert_texttrack(captions)
  assert.equal(r.ok, true)
  assert.match(r.data.note, /are showing\. The old track \/videos\/1\/texttracks\/9 is hidden and may still be on the video.*busy/)
  assert.deepEqual(v.seen(), ['10'])
})

test('captions that were hidden stay hidden, and the result says so', async () => {
  const v = vimeo({ tracks: [track(9, { active: false })] })
  assert.match((await v.tools.vimeo_upsert_texttrack(captions)).data.note, /hidden too/)
  assert.deepEqual(v.seen(), [])
})

test('a delete that worked, but answered 503, is not reported as failed', async () => {
  const v = vimeo({ fail: { DELETE: [503, 404] } })
  assert.equal((await v.tools.vimeo_delete_texttrack({ trackUri: track(9).uri })).ok, true)
  const gone = vimeo({ fail: { DELETE: [404] } })
  assert.equal((await gone.tools.vimeo_delete_texttrack({ trackUri: track(9).uri })).error.code, 'not_found')
})

test('an answer that never comes, a redirect and an odd list are errors', async () => {
  const client = (request, more) => new VimeoClient({ accessToken: 't', ...more }, () => ({ request }))
  await assert.rejects(client(() => {}, { timeoutMs: 5 }).updateMetadata('1', { name: 'x' }), /not known whether this was done/)
  await assert.rejects(client((o, cb) => cb(null, {}, 302, {})).updateMetadata('1', { name: 'x' }), /HTTP 302/)
  await assert.rejects(client((o, cb) => cb(null, {}, 200, {})).listTextTracks('1'), /gave no list/)
  let asked
  await client((o, cb) => { asked = o.path; cb(null, {}, 200, {}) }).getVideo('1')
  assert.match(asked, /\blanguage\b/) // the skills choose captions or subtitles by it
  const stored = client((o, cb) => cb(new SyntaxError('Unexpected token O'), 'OK', 200, {}))
  assert.equal(await stored.uploadTextTrackFile('https://captions.cloud.vimeo.com/x', CUES), 200)
})

test('an upload that goes quiet is an error, and one that moves is not', async () => {
  const filePath = join(folder(), 'lesson.mp4'); writeFileSync(filePath, 'video')
  const upload = (run) => new VimeoClient({ accessToken: 't', stallMs: 60 }, () => ({ upload: run })).uploadVideo(filePath, { name: 'x' })
  await assert.rejects(upload(() => {}), /no progress/)
  const slow = (f, p, done, progress) => { let n = 0; const tick = setInterval(() => { progress(); if (++n === 6) { clearInterval(tick); done('/videos/2') } }, 20) }
  assert.equal(await upload(slow), '/videos/2')
})

test('a long list is read to its end, because a hidden track would be made twice', async () => {
  const pages = { '/videos/1/texttracks?per_page=100': { data: [{ uri: 'a' }], paging: { next: '/x' } }, '/videos/1/texttracks?per_page=100&page=2': { data: [{ uri: 'b' }], paging: { next: null } } }
  const client = new VimeoClient({ accessToken: 't' }, () => ({ request: (o, cb) => cb(null, pages[o.path], 200, {}) }))
  assert.deepEqual((await client.listTextTracks('1')).map((t) => t.uri), ['a', 'b'])
  const endless = new VimeoClient({ accessToken: 't' }, () => ({ request: (o, cb) => cb(null, { data: [{}], paging: { next: '/x' } }, 200, {}) }))
  await assert.rejects(endless.listVersions('1'), /does not end/)
})

test('a file that cannot be used is refused before Vimeo is told of a new version', async () => {
  const dir = folder()
  const file = (name, text = 'video') => { writeFileSync(join(dir, name), text); return join(dir, name) }
  const bad = [join(dir, 'no.mp4'), file('empty.mp4', ''), dir, 'lesson.mp4', file('notes.txt')]
  if (process.platform !== 'win32') { // no file modes there, and a link needs admin rights
    chmodSync(file('locked.mp4'), 0); bad.push(join(dir, 'locked.mp4'))
    symlinkSync(file('id_ed25519'), join(dir, 'link.mp4')); bad.push(join(dir, 'link.mp4'))
  }
  file('here.mp4'); const home = process.cwd()
  process.chdir(dir)
  try { assert.equal((await vimeo().tools.vimeo_replace_source({ videoUri: '/videos/1', filePath: 'here.mp4' })).error?.code, 'invalid_input') } finally { process.chdir(home) }
  for (const filePath of bad) {
    const v = vimeo()
    for (const r of [await v.tools.vimeo_replace_source({ videoUri: '/videos/1', filePath }), await v.tools.vimeo_upload_video({ filePath, name: 'x' })]) {
      assert.equal(r.error.code, 'invalid_input', filePath)
    }
    assert.deepEqual(v.sent, [])
  }
})

test('a replace is sent once, to the right video, and says when it failed or the file changed', async () => {
  const filePath = join(folder(), 'lesson.mp4'); writeFileSync(filePath, 'video')
  const v = vimeo(); const args = { videoUri: '/videos/1', filePath }
  assert.equal((await v.tools.vimeo_replace_source(args)).ok, true)
  assert.deepEqual(v.sent, [`replace /videos/1 with ${filePath}`])
  v.upload = (done, failed) => failed('Unable to initiate an upload. [Error: {"error":"You must provide a valid authenticated access token."}]')
  assert.equal((await v.tools.vimeo_replace_source(args)).error.code, 'auth_scope')
  v.upload = (done, failed) => failed('Unable to initiate an upload. [Error: {"error":"This video is locked."}]')
  assert.equal((await v.tools.vimeo_replace_source(args)).error.code, 'unknown')
  v.upload = (done, failed) => failed(new Error('tus: failed to upload chunk'))
  assert.equal((await v.tools.vimeo_replace_source(args)).error.code, 'upload_interrupted')
  assert.equal(v.sent.length, 4)
  let text = 'a longer video'
  v.upload = (done) => { writeFileSync(filePath, text += '!'); done() }
  for (const r of [await v.tools.vimeo_replace_source(args), await v.tools.vimeo_upload_video({ filePath, name: 'x' })]) assert.match(r.error?.message ?? '', /changed during the upload/)
})

test('an argument that a tool does not know is refused, not ignored', async () => {
  const v = vimeo()
  const wrong = await callTool(v.tools, 'vimeo_update_video_metadata', { videoId: '1', title: 'New' })
  assert.equal(wrong.isError, true)
  const { ok, error } = JSON.parse(wrong.content[0].text)
  assert.deepEqual([ok, error.code], [false, 'invalid_input'])
  assert.match(error.message, /title.*videoId, name, description/)
  assert.equal((await callTool(v.tools, 'vimeo_upsert_texttrack', { ...captions, language: null })).isError, true)
  assert.equal((await callTool(vimeo({ fail: { GET: [404] } }).tools, 'vimeo_list_texttracks', { videoId: '1' })).isError, true)
  const missing = await callTool(v.tools, 'vimeo_replace_source', { videoUri: '/videos/1' })
  assert.match(missing.content[0].text, /filePath is required/)
  for (const args of [{ videoId: '1' }, { videoId: '1', name: ' ' }, { videoId: '1', name: null }, { videoId: '1', name: 'x', description: null }, { videoId: 9007199254740993, name: 'x' }]) {
    assert.equal((await v.tools.vimeo_update_video_metadata(args)).error?.code, 'invalid_input', JSON.stringify(args))
  }
  assert.deepEqual(v.sent, [])
})

test('the launcher does not report a killed server as a clean end, and leaves a running upload alone', async () => {
  const dir = folder()
  mkdirSync(join(dir, 'vimeo-mcp')); writeFileSync(join(dir, 'vimeo-mcp', 'index.js'), '')
  const child = new EventEmitter(); const exits = []; const before = process.listenerCount('SIGTERM')
  await main({ env: { VIMEO_MCP_DATA: dir, VIMEO_ACCESS_TOKEN: 't' }, spawn: () => child, stderrWrite () {}, exit: (c) => exits.push(c) })
  assert.equal(process.listenerCount('SIGTERM'), before)
  child.emit('exit', null, 'SIGKILL')
  assert.deepEqual(exits, [137])
})

test('the install hook lets one session install at a time', () => {
  const dir = folder(); const bin = join(dir, 'bin'); const lock = join(dir, 'data', '.install.lock')
  mkdirSync(bin); mkdirSync(lock, { recursive: true })
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nmkdir -p node_modules\necho ran >> "${dir}/npm.log"\n`); chmodSync(join(bin, 'npm'), 0o755)
  const run = () => spawnSync('bash', ['-c', 'MAIN=$$ exec bash "$0"', join(root, 'scripts', 'install-deps.sh')], { env: { PATH: `${bin}:${process.env.PATH}`, CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: join(dir, 'data') }, encoding: 'utf8' })
  const waiting = run()
  assert.equal(waiting.status, 0)
  assert.match(waiting.stderr, /another session is installing/)
  assert.equal(existsSync(join(dir, 'npm.log')), false)
  const old = new Date(Date.now() - 11 * 60 * 1000)
  utimesSync(lock, old, old) // left by a session that was killed
  assert.equal(run().status, 0)
  assert.equal(existsSync(join(dir, 'npm.log')), true)
  assert.equal(existsSync(lock), false)
  if (process.platform === 'win32') return // a kill looks different there
  rmSync(join(dir, 'npm.log')); rmSync(join(dir, 'data'), { recursive: true })
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nmkdir -p node_modules\nkill -9 $MAIN\n')
  assert.equal(run().status, null) // killed in the middle of npm
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nmkdir -p node_modules\necho ran >> "${dir}/npm.log"\n`)
  utimesSync(lock, old, old)
  assert.equal(run().status, 0)
  assert.equal(readFileSync(join(dir, 'npm.log'), 'utf8'), 'ran\n', 'a killed install is done again')
  assert.equal(existsSync(lock), false)
  run()
  assert.equal(readFileSync(join(dir, 'npm.log'), 'utf8'), 'ran\n', 'and a finished one is not')
})
