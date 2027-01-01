import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VimeoClient } from '../lib/vimeo-client.js'

const dir = mkdtempSync(join(tmpdir(), 'vimeo-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const MP4 = join(dir, 'new.mp4')
writeFileSync(MP4, 'video')

function fakeFactory (recorder) {
  return () => ({
    request (options, cb) {
      recorder.push(options)
      if (options.path === '/me?fields=uri,name') {
        return cb(null, { uri: '/users/1', name: 'iDD' }, 200, {})
      }
      if (options.method === 'GET' && options.path.includes('/texttracks')) {
        return cb(null, { data: [{ uri: '/t/9', language: 'es', type: 'captions' }] }, 200, {})
      }
      if (options.method === 'POST' && options.path.includes('/texttracks')) {
        return cb(null, { uri: '/t/10', link: 'https://captions.cloud.vimeo.com/abc' }, 201, {})
      }
      if (options.method === 'PUT') {
        return cb(null, '', 200, {})
      }
      if (options.method === 'PATCH') {
        return cb(null, { uri: options.path, name: options.query.name }, 200, {})
      }
      return cb(null, {}, 200, {})
    },
    replace (file, videoUri, params, complete) {
      recorder.push({ replace: { file, videoUri } })
      complete(videoUri)
    }
  })
}

test('whoami returns account body', async () => {
  const rec = []
  const c = new VimeoClient({ accessToken: 't' }, fakeFactory(rec))
  const me = await c.whoami()
  assert.equal(me.name, 'iDD')
})

test('listTextTracks returns the data array', async () => {
  const c = new VimeoClient({ accessToken: 't' }, fakeFactory([]))
  const tracks = await c.listTextTracks('123')
  assert.equal(tracks[0].language, 'es')
})

test('createTextTrack returns uri and link', async () => {
  const c = new VimeoClient({ accessToken: 't' }, fakeFactory([]))
  const r = await c.createTextTrack('123', { type: 'captions', language: 'fr' })
  assert.equal(r.link, 'https://captions.cloud.vimeo.com/abc')
})

test('replaceSource resolves with the video uri', async () => {
  const c = new VimeoClient({ accessToken: 't' }, fakeFactory([]))
  const uri = await c.replaceSource(MP4, '/videos/123')
  assert.equal(uri, '/videos/123')
})

test('request error rejects with statusCode attached', async () => {
  const c = new VimeoClient({ accessToken: 't' }, () => ({
    request (o, cb) { cb('boom', null, 500, {}) }
  }))
  await assert.rejects(() => c.whoami(), (e) => e.statusCode === 500)
})

test('uploadTextTrackFile targets the caption host with the stripped path and bearer header', async () => {
  const rec = []
  const c = new VimeoClient({ accessToken: 'tok' }, fakeFactory(rec))
  await c.uploadTextTrackFile('https://captions.cloud.vimeo.com/up/xyz', 'WEBVTT')
  const put = rec.find(o => o.method === 'PUT')
  assert.equal(put.hostname, 'captions.cloud.vimeo.com')
  assert.equal(put.path, 'up/xyz')
  assert.equal(put.headers.Authorization, 'bearer tok')
  assert.equal(put.headers['Content-Type'], 'text/plain')
})

test('createTextTrack records correct method, path, Content-Type header, and query shape', async () => {
  const rec = []
  const c = new VimeoClient({ accessToken: 't' }, () => ({
    request (options, cb) {
      rec.push(options)
      cb(null, { uri: '/t/10', link: 'https://captions.cloud.vimeo.com/abc' }, 201, {})
    }
  }))
  await c.createTextTrack('123', { type: 'subtitles', language: 'es' })
  const call = rec[0]
  assert.equal(call.method, 'POST')
  assert.equal(call.path, '/videos/123/texttracks')
  assert.equal(call.headers['Content-Type'], 'application/json')
  assert.deepEqual(call.query, { type: 'subtitles', language: 'es', name: 'es' })
})

test('uploadTextTrackFile records correct method, hostname, path, Authorization, Content-Type, and body', async () => {
  const rec = []
  const c = new VimeoClient({ accessToken: 'tok' }, () => ({
    request (options, cb) {
      rec.push(options)
      cb(null, '', 200, {})
    }
  }))
  await c.uploadTextTrackFile('https://captions.cloud.vimeo.com/up/x', 'WEBVTT...')
  const call = rec[0]
  assert.equal(call.method, 'PUT')
  assert.equal(call.hostname, 'captions.cloud.vimeo.com')
  assert.equal(call.path, 'up/x')
  assert.equal(call.headers.Authorization, 'bearer tok')
  assert.equal(call.headers['Content-Type'], 'text/plain')
  assert.equal(call.body, 'WEBVTT...')
})

test('uploadTextTrackFile rejects with statusCode 400 for invalid host', async () => {
  const c = new VimeoClient({ accessToken: 'tok' }, () => ({
    request (options, cb) { cb(null, '', 200, {}) }
  }))
  await assert.rejects(
    () => c.uploadTextTrackFile('https://evil.example.com/x', 'data'),
    (e) => e.statusCode === 400
  )
})

test('uploadTextTrackFile rejects with statusCode 400 for empty contents', async () => {
  const c = new VimeoClient({ accessToken: 'tok' }, () => ({
    request (options, cb) { cb(null, '', 200, {}) }
  }))
  await assert.rejects(
    () => c.uploadTextTrackFile('https://captions.cloud.vimeo.com/up/x', ''),
    (e) => e.statusCode === 400
  )
})

test('listVersions returns the data array', async () => {
  const c = new VimeoClient({ accessToken: 't' }, () => ({
    request (o, cb) {
      if (o.method === 'GET' && o.path === '/videos/123/versions?fields=uri,filename,created_time,filesize&per_page=100') {
        return cb(null, { data: [{ uri: '/videos/123/versions/9', filename: 'rev2.mp4', created_time: '2026-01-01T00:00:00+00:00', filesize: 4025322521 }] }, 200, {})
      }
      return cb(null, {}, 200, {})
    }
  }))
  const v = await c.listVersions('123')
  assert.equal(v[0].uri, '/videos/123/versions/9')
  assert.equal(v[0].filename, 'rev2.mp4')
})

test('uploadVideo resolves the uri from the upload complete callback and passes params', async () => {
  const calls = []
  const fake = {
    request: (o, cb) => cb(null, {}, 200, {}),
    upload: (file, params, complete) => {
      calls.push({ file, params })
      complete('/videos/987654')
    }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  const uri = await c.uploadVideo(MP4, { name: 'Course Intro', description: 'Module 1' })
  assert.equal(uri, '/videos/987654')
  assert.equal(calls[0].file, MP4)
  assert.deepEqual(calls[0].params, { name: 'Course Intro', description: 'Module 1' })
})

test('uploadVideo omits undefined params and rejects on error callback', async () => {
  const fake = {
    request: (o, cb) => cb(null, {}, 200, {}),
    upload: (file, params, complete, progress, error) => {
      assert.deepEqual(params, { name: 'Only Name' })
      error('tus exploded')
    }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  await assert.rejects(
    () => c.uploadVideo(MP4, { name: 'Only Name' }),
    (e) => e.message === 'tus exploded'
  )
})

test('moveVideoToFolder PUTs the projects path and returns the status code', async () => {
  const seen = []
  const fake = {
    request: (o, cb) => { seen.push(o); cb(null, {}, 204, {}) }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  const code = await c.moveVideoToFolder('555', '987654')
  assert.equal(code, 204)
  assert.equal(seen[0].method, 'PUT')
  assert.equal(seen[0].path, '/me/projects/555/videos/987654')
})

test('moveVideoToFolder rejects non-digits ids with statusCode 400 before any request', async () => {
  const seen = []
  const fake = {
    request: (o, cb) => { seen.push(o); cb(null, {}, 204, {}) }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  for (const [folderId, videoId] of [
    ['../me', '987654'],
    ['555', '987654?x=1'],
    ['', '987654'],
    ['555', ''],
    [undefined, '987654'],
    ['555/videos/1', '987654']
  ]) {
    await assert.rejects(
      () => c.moveVideoToFolder(folderId, videoId),
      (e) => e.statusCode === 400 && /must be a digits-only id/.test(e.message)
    )
  }
  assert.deepEqual(seen, [])
})

test('every id-consuming method rejects a non-digits videoId with statusCode 400 before any request', async () => {
  const seen = []
  const fake = {
    request: (o, cb) => { seen.push(o); cb(null, {}, 200, {}) }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  const badId = '123?fields=privacy'
  const attempts = [
    () => c.getVideo(badId),
    () => c.listVersions(badId),
    () => c.listTextTracks(badId),
    () => c.createTextTrack(badId, { type: 'captions', language: 'es' }),
    () => c.updateMetadata(badId, { name: 'X' }),
    () => c.getUploadStatus(badId)
  ]
  for (const attempt of attempts) {
    await assert.rejects(
      attempt,
      (e) => e.statusCode === 400 && /videoId must be a digits-only id/.test(e.message)
    )
  }
  assert.deepEqual(seen, [])
})

test('deleteTextTrack rejects a trackUri outside /videos/{id}/texttracks/{id} with statusCode 400', async () => {
  const seen = []
  const fake = {
    request: (o, cb) => { seen.push(o); cb(null, '', 204, {}) }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  for (const bad of ['/me', '/videos/123', '/videos/123/texttracks/456?x=1', 'videos/123/texttracks/456', '', undefined]) {
    await assert.rejects(
      () => c.deleteTextTrack(bad),
      (e) => e.statusCode === 400 && /trackUri has an unexpected shape/.test(e.message)
    )
  }
  assert.deepEqual(seen, [])
  const code = await c.deleteTextTrack('/videos/123/texttracks/456')
  assert.equal(code, 204)
  assert.equal(seen[0].path, '/videos/123/texttracks/456')
})

test('replaceSource rejects a videoUri outside /videos/{id} with statusCode 400', async () => {
  const calls = []
  const fake = {
    request: (o, cb) => cb(null, {}, 200, {}),
    replace: (file, videoUri, params, complete) => { calls.push(videoUri); complete(videoUri) }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  for (const bad of ['/me/videos/123', '/videos/123/versions/9', 'videos/123', '123', '']) {
    assert.throws(
      () => c.replaceSource(MP4, bad),
      (e) => e.statusCode === 400 && /videoUri has an unexpected shape/.test(e.message)
    )
  }
  assert.deepEqual(calls, [])
})

test('uploadVideo rejects an empty or non-string filePath with statusCode 400 before touching the tus client', async () => {
  const calls = []
  const fake = {
    request: (o, cb) => cb(null, {}, 200, {}),
    upload: (file, params, complete) => { calls.push(file); complete('/videos/1') }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  for (const bad of ['', '   ', undefined, null, 42, '/tmp/a\0b.mp4']) {
    assert.throws(
      () => c.uploadVideo(bad, { name: 'X' }),
      (e) => e.statusCode === 400 && /filePath must be a non-empty local file path/.test(e.message)
    )
  }
  assert.deepEqual(calls, [])
})

test('replaceSource rejects an empty or non-string filePath with statusCode 400 before touching the replace client', async () => {
  const calls = []
  const fake = {
    request: (o, cb) => cb(null, {}, 200, {}),
    replace: (file, videoUri, params, complete) => { calls.push(file); complete(videoUri) }
  }
  const c = new VimeoClient({ accessToken: 't' }, () => fake)
  for (const bad of ['', '   ', undefined, null, 42, '/tmp/a\0b.mp4']) {
    assert.throws(
      () => c.replaceSource(bad, '/videos/123'),
      (e) => e.statusCode === 400 && /filePath must be a non-empty local file path/.test(e.message)
    )
  }
  assert.deepEqual(calls, [])
})
