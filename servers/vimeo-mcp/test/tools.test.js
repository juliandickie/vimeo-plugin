import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeTools } from '../lib/tools.js'
import { VimeoClient } from '../lib/vimeo-client.js'

const CUES = 'WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n'

function stubClient (overrides = {}) {
  return Object.assign({
    whoami: async () => ({ uri: '/users/1', name: 'iDD' }),
    getVideo: async () => ({ uri: '/videos/1', name: 'V', description: 'D' }),
    listTextTracks: async () => [{ uri: '/t/9', language: 'es', type: 'captions' }],
    createTextTrack: async () => ({ uri: '/t/10', link: 'https://captions.cloud.vimeo.com/x' }),
    uploadTextTrackFile: async () => 200,
    deleteTextTrack: async () => 204,
    showTextTrack: async () => ({}),
    updateMetadata: async (id, m) => ({ uri: `/videos/${id}`, name: m.name }),
    replaceSource: async () => '/videos/1',
    getUploadStatus: async () => ({ upload: { status: 'complete' }, transcode: { status: 'complete' } }),
    uploadVideo: async () => '/videos/987654',
    moveVideoToFolder: async () => 204
  }, overrides)
}

test('vimeo_whoami returns ok with account', async () => {
  const tools = makeTools(stubClient())
  const r = await tools.vimeo_whoami({})
  assert.equal(r.ok, true)
  assert.equal(r.data.name, 'iDD')
})

test('vimeo_upsert_texttrack replaces when language exists', async () => {
  const calls = []
  const tools = makeTools(stubClient({
    deleteTextTrack: async (uri) => { calls.push(['delete', uri]); return 204 },
    createTextTrack: async () => { calls.push(['create']); return { uri: '/t/11', link: 'https://captions.cloud.vimeo.com/y' } },
    uploadTextTrackFile: async () => { calls.push(['put']); return 200 },
    showTextTrack: async () => { calls.push(['show']) }
  }))
  const r = await tools.vimeo_upsert_texttrack({
    videoId: '1', type: 'captions', language: 'es', contents: CUES
  })
  assert.equal(r.ok, true)
  assert.deepEqual(calls.map(c => c[0]), ['create', 'put', 'show', 'delete'])
})

test('vimeo_upsert_texttrack creates when language absent', async () => {
  const calls = []
  const tools = makeTools(stubClient({
    listTextTracks: async () => [],
    deleteTextTrack: async () => { calls.push(['delete']); return 204 },
    createTextTrack: async () => { calls.push(['create']); return { uri: '/t/11', link: 'https://captions.cloud.vimeo.com/y' } },
    uploadTextTrackFile: async () => { calls.push(['put']); return 200 },
    showTextTrack: async () => { calls.push(['show']) }
  }))
  const r = await tools.vimeo_upsert_texttrack({
    videoId: '1', type: 'captions', language: 'fr', contents: CUES
  })
  assert.equal(r.ok, true)
  assert.deepEqual(calls.map(c => c[0]), ['create', 'put'])
})

test('transient error is retried then surfaces typed failure', async () => {
  let n = 0
  const tools = makeTools(stubClient({
    whoami: async () => { n++; const e = new Error('boom'); e.statusCode = 503; throw e }
  }), { retries: 2, backoffMs: 0 })
  const r = await tools.vimeo_whoami({})
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'transient')
  assert.equal(n, 3)
})

test('vimeo_get_upload_status reports ready', async () => {
  const tools = makeTools(stubClient())
  const r = await tools.vimeo_get_upload_status({ videoId: '1' })
  assert.equal(r.ok, true)
  assert.equal(r.data.ready, true)
})

test('vimeo_upsert_texttrack returns invalid_input when createTextTrack response has no link', async () => {
  const tools = makeTools(stubClient({
    createTextTrack: async () => ({ uri: '/t/11' })
  }), { retries: 0 })
  const r = await tools.vimeo_upsert_texttrack({
    videoId: '1', type: 'captions', language: 'fr', contents: CUES
  })
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'invalid_input')
})

test('vimeo_list_versions returns ok with the versions array', async () => {
  const tools = makeTools(stubClient({
    listVersions: async () => [{ uri: '/videos/1/versions/5', filename: 'a.mp4', created_time: 't' }]
  }))
  const r = await tools.vimeo_list_versions({ videoId: '1' })
  assert.equal(r.ok, true)
  assert.equal(r.data[0].uri, '/videos/1/versions/5')
})

test('vimeo_upsert_texttrack fails with transient when uploadTextTrackFile resolves 503', async () => {
  const tools = makeTools(stubClient({
    listTextTracks: async () => [],
    createTextTrack: async () => ({ uri: '/t/11', link: 'https://captions.cloud.vimeo.com/y' }),
    uploadTextTrackFile: async () => 503
  }), { retries: 0, backoffMs: 0 })
  const r = await tools.vimeo_upsert_texttrack({
    videoId: '1', type: 'captions', language: 'fr', contents: CUES
  })
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'transient')
})

test('vimeo_upsert_texttrack fails with invalid_input when uploadTextTrackFile resolves 422', async () => {
  const tools = makeTools(stubClient({
    listTextTracks: async () => [],
    createTextTrack: async () => ({ uri: '/t/11', link: 'https://captions.cloud.vimeo.com/y' }),
    uploadTextTrackFile: async () => 422
  }), { retries: 0, backoffMs: 0 })
  const r = await tools.vimeo_upsert_texttrack({
    videoId: '1', type: 'captions', language: 'fr', contents: CUES
  })
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'invalid_input')
})

test('vimeo_upsert_texttrack succeeds and reports httpStatus 200 when uploadTextTrackFile resolves 200', async () => {
  const tools = makeTools(stubClient({
    listTextTracks: async () => [],
    createTextTrack: async () => ({ uri: '/t/11', link: 'https://captions.cloud.vimeo.com/y' }),
    uploadTextTrackFile: async () => 200
  }), { retries: 0, backoffMs: 0 })
  const r = await tools.vimeo_upsert_texttrack({
    videoId: '1', type: 'captions', language: 'fr', contents: CUES
  })
  assert.equal(r.ok, true)
  assert.equal(r.data.httpStatus, 200)
})

test('vimeo_upload_video returns uri and parsed videoId', async () => {
  const tools = makeTools(stubClient())
  const r = await tools.vimeo_upload_video({ filePath: '/tmp/new.mp4', name: 'Course Intro' })
  assert.equal(r.ok, true)
  assert.deepEqual(r.data, { uri: '/videos/987654', videoId: '987654' })
})

test('vimeo_upload_video passes filePath, name, and description through to the client', async () => {
  const seen = []
  const tools = makeTools(stubClient({
    uploadVideo: async (filePath, params) => { seen.push([filePath, params]); return '/videos/987654' }
  }))
  const r = await tools.vimeo_upload_video({ filePath: '/tmp/new.mp4', name: 'Course Intro', description: 'Module 1' })
  assert.equal(r.ok, true)
  assert.deepEqual(seen, [['/tmp/new.mp4', { name: 'Course Intro', description: 'Module 1' }]])
})

test('vimeo_upload_video does not retry a transient failure', async () => {
  let n = 0
  const tools = makeTools(stubClient({
    uploadVideo: async () => { n++; const e = new Error('gateway'); e.statusCode = 503; throw e }
  }), { retries: 3, backoffMs: 0 })
  const r = await tools.vimeo_upload_video({ filePath: '/tmp/new.mp4', name: 'X' })
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'transient')
  assert.equal(n, 1)
})

test('vimeo_upload_video fails typed on an unexpected uri shape', async () => {
  const tools = makeTools(stubClient({ uploadVideo: async () => 'not-a-uri' }))
  const r = await tools.vimeo_upload_video({ filePath: '/tmp/new.mp4', name: 'X' })
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'invalid_input')
})

test('vimeo_move_to_folder passes ids in order and reports the status', async () => {
  const seen = []
  const tools = makeTools(stubClient({
    moveVideoToFolder: async (folderId, videoId) => { seen.push([folderId, videoId]); return 204 }
  }))
  const r = await tools.vimeo_move_to_folder({ videoId: '987654', folderId: '555' })
  assert.equal(r.ok, true)
  assert.deepEqual(r.data, { moved: true, httpStatus: 204 })
  assert.deepEqual(seen, [['555', '987654']])
})

test('vimeo_move_to_folder fails on a non-204 status', async () => {
  const tools = makeTools(stubClient({ moveVideoToFolder: async () => 403 }))
  const r = await tools.vimeo_move_to_folder({ videoId: '987654', folderId: '555' })
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'auth_scope')
})

// Integration through the REAL VimeoClient (not a stub) - a client-layer
// guard throw must surface as a typed invalid_input result, not an
// unhandled rejection, and must never reach the wire.
test('a real-client guard rejection surfaces as invalid_input through the tools layer', async () => {
  const seen = []
  const client = new VimeoClient({ accessToken: 't' }, () => ({
    request: (o, cb) => { seen.push(o); cb(null, {}, 204, {}) }
  }))
  const tools = makeTools(client, { retries: 3, backoffMs: 0 })
  const r = await tools.vimeo_move_to_folder({ videoId: '987654', folderId: '../evil' })
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'invalid_input')
  assert.deepEqual(seen, [])
})

// The mirror of "vimeo_upload_video does not retry a transient failure" -
// the folder move is idempotent, so it IS retried.
test('vimeo_move_to_folder retries a transient failure and succeeds', async () => {
  let n = 0
  const tools = makeTools(stubClient({
    moveVideoToFolder: async () => {
      n++
      if (n === 1) { const e = new Error('gateway'); e.statusCode = 503; throw e }
      return 204
    }
  }), { retries: 2, backoffMs: 0 })
  const r = await tools.vimeo_move_to_folder({ videoId: '987654', folderId: '555' })
  assert.equal(r.ok, true)
  assert.deepEqual(r.data, { moved: true, httpStatus: 204 })
  assert.equal(n, 2)
})
