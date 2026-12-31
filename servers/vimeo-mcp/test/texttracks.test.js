import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planTextTrackUpsert } from '../lib/texttracks.js'

test('no existing tracks means create', () => {
  const r = planTextTrackUpsert([], { type: 'captions', language: 'en' })
  assert.deepEqual(r, { action: 'create', old: null })
})

test('matching language and type means replace', () => {
  const existing = [{ uri: '/videos/1/texttracks/9', language: 'es', type: 'captions' }]
  const r = planTextTrackUpsert(existing, { type: 'captions', language: 'es' })
  assert.deepEqual(r, { action: 'replace', old: existing[0] })
})

test('different language means create', () => {
  const existing = [{ uri: '/videos/1/texttracks/9', language: 'es', type: 'captions' }]
  const r = planTextTrackUpsert(existing, { type: 'captions', language: 'fr' })
  assert.deepEqual(r, { action: 'create', old: null })
})

test('the track that viewers see is the one to replace, and only one of the same type', () => {
  const at = (uri, more) => ({ uri, language: 'en-US', type: 'captions', ...more })
  const tracks = [at('subtitles', { type: 'subtitles' }), at('draft', { active: false }), at('live', { active: true })]
  assert.equal(planTextTrackUpsert(tracks, { type: 'captions', language: 'en-us' }).old.uri, 'live')
  assert.equal(planTextTrackUpsert(tracks.slice(0, 1), { type: 'captions', language: 'en-US' }).action, 'create')
})
