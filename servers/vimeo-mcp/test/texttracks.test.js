import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asVtt, planTextTrackUpsert } from '../lib/texttracks.js'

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

test('SRT text becomes VTT, and only its times change', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,500\nAt 10:30,5 a gap of 0,5 mm\n\n2\n01:00:03,000-->01:00:04,000\nHi\n'
  const vtt = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nAt 10:30,5 a gap of 0,5 mm\n\n2\n01:00:03.000-->01:00:04.000\nHi\n'
  assert.equal(asVtt(srt), vtt)
  assert.equal(asVtt('\uFEFF\n' + srt), vtt)
  for (const end of ['\r\n', '\r']) assert.equal(asVtt(srt.replaceAll('\n', end)), 'WEBVTT\n\n' + vtt.slice(8).replaceAll('\n', end))
})

test('SRT without empty lines between captions, and with font tags, reads as Vimeo reads SRT', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\n<font color="#ffffff">Tooth</font>\n42\n2\n00:00:02,000 --> 00:00:03,000\nHi\n42\n\n3\n00:00:03,000 --> 00:00:04,000\nBye\n'
  const vtt = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nTooth\n42\n\n2\n00:00:02.000 --> 00:00:03.000\nHi\n42\n\n3\n00:00:03.000 --> 00:00:04.000\nBye\n'
  for (const end of ['\n', '\r\n', '\r']) assert.equal(asVtt(srt.replaceAll('\n', end)), 'WEBVTT\n\n' + vtt.slice(8).replaceAll('\n', end))
})

test('a font tag that is not closed takes no words or times with it', () => {
  const cues = (time) => `1\n${time}\n<font>Stop</font\n\n2\n${time}\nHere\n`
  assert.equal(asVtt(cues('00:00:01,000 --> 00:00:02,000')), 'WEBVTT\n\n' + cues('00:00:01.000 --> 00:00:02.000').replace('<font>', ''))
})

test('VTT text is sent as it is, unless its times are written as in SRT', () => {
  for (const vtt of ['WEBVTT\n\n00:01.000 --> 00:02.000 position:10%,line-left line:10,end\nHi', '\uFEFFWEBVTT - Lesson 1\r\n\r\n00:01.000 --> 00:02.000\r\nHi']) assert.equal(asVtt(vtt), vtt)
  assert.equal(asVtt('WEBVTT\n\n00:00:01,000 --> 00:00:02,000\nHi'), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi')
})
