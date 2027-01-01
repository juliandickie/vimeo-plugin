import { classifyVimeoError, ERROR_CODES } from './errors.js'
import { asVtt, planTextTrackUpsert } from './texttracks.js'
import { interpretUploadStatus } from './status.js'

const RETRYABLE = new Set([ERROR_CODES.TRANSIENT, ERROR_CODES.RATE_LIMITED])

function sleep (ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function withRetry (fn, retries, backoffMs) {
  let attempt = 0
  // total tries = retries + 1
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await fn()
    } catch (err) {
      const classified = classifyVimeoError(err)
      if (!err.once && RETRYABLE.has(classified.code) && attempt < retries) {
        attempt++
        await sleep(backoffMs * attempt)
        continue
      }
      throw Object.assign(new Error(classified.message), { classified })
    }
  }
}

function videoIdFromUri (uri) {
  const m = typeof uri === 'string' ? uri.match(/^\/videos\/(\d+)/) : null
  if (!m) {
    throw Object.assign(new Error(`unexpected video uri ${uri}`), { statusCode: 400 })
  }
  return m[1]
}

export function makeTools (client, opts = {}) {
  const retries = opts.retries ?? 3
  const backoffMs = opts.backoffMs ?? 500

  function ok (data) { return { ok: true, data } }
  function fail (err) {
    const classified = err.classified || classifyVimeoError(err)
    return { ok: false, error: classified }
  }

  async function runWith (fn, r) {
    try {
      return ok(await withRetry(fn, r, backoffMs))
    } catch (err) {
      return fail(err)
    }
  }

  function run (fn) { return runWith(fn, retries) }

  // A delete that worked can still answer 5xx, and the next try then finds nothing there.
  function removeTrack (trackUri) {
    let tried = false
    return run(async () => {
      try {
        return await client.deleteTextTrack(trackUri)
      } catch (err) {
        if (tried && err.statusCode === 404) return 204
        tried = true
        throw err
      }
    })
  }

  return {
    vimeo_whoami: () => run(() => client.whoami()),

    vimeo_get_video: ({ videoId }) => run(() => client.getVideo(videoId)),

    vimeo_list_versions: ({ videoId }) => run(() => client.listVersions(videoId)),

    vimeo_list_texttracks: ({ videoId }) => run(() => client.listTextTracks(videoId)),

    vimeo_update_video_metadata: ({ videoId, name, description }) =>
      run(() => client.updateMetadata(videoId, { name, description })),

    vimeo_delete_texttrack: ({ trackUri }) => removeTrack(trackUri),

    vimeo_upsert_texttrack: async ({ videoId, type, language, name, contents }) => {
      // A VTT file starts with WEBVTT and an SRT file with its first cue, such as 00:01.000 --> 00:02.000. A web page
      // can hold such a line further on. Vimeo takes times with no words under them, and shows nothing.
      if (typeof contents !== 'string' || !/^\uFEFF?\s*(?:WEBVTT\b[\s\S]*?[\r\n]\s*|\d+\s*[\r\n]\s*)?(?:\d+:)?\d\d:\d\d(?:[.,]\d{1,3})?[ \t]*-->[ \t]*(?:\d+:)?\d\d:\d\d/.test(contents) || !/-->.*(?:\r\n?|\n)[ \t]*\S/.test(contents)) {
        return fail(Object.assign(new Error('contents is not the text of a VTT or SRT file with words in it - nothing was changed'), { statusCode: 400 }))
      }
      // The old track stays, and stays visible, until the new one is up. Every finished step is kept
      // between tries, so a second try never makes a second track or removes another one.
      let plan, created, httpStatus
      const result = await run(async () => {
        plan ??= planTextTrackUpsert(await client.listTextTracks(videoId), { type, language })
        const { old } = plan
        created ??= await client.createTextTrack(videoId, { type, language, name: name ?? old?.name, active: !old }).catch((err) => {
          if (err.statusCode >= 400 && err.statusCode < 500) throw err
          // Vimeo may have made the track, so asking again could make a second one.
          throw Object.assign(new Error(`${err.message} - Vimeo may have made a new empty track, so check the tracks before you try again. No other track was changed`), { statusCode: err.statusCode, once: true })
        })
        if (typeof created?.link !== 'string') {
          throw Object.assign(new Error(`texttrack create response missing upload link${created?.uri ? '' : ' - Vimeo may have made a new empty track, so check the tracks'}`), { statusCode: 400 })
        }
        if (!httpStatus) {
          const code = await client.uploadTextTrackFile(created.link, asVtt(contents))
          if (typeof code !== 'number' || code < 200 || code >= 300) {
            throw Object.assign(new Error(`texttrack upload returned HTTP ${code}`), { statusCode: code })
          }
          httpStatus = code
        }
        if (old && old.active !== false) await client.showTextTrack(created.uri)
        return { action: plan.action, trackUri: created.uri, httpStatus }
      })
      if (!result.ok) {
        // A track that never got its captions is of no use, and each new run would leave one more.
        if (created?.uri && !httpStatus && (await removeTrack(created.uri)).ok) {
          result.error = { ...result.error, message: `${result.error.message} - the tracks on the video are as they were` }
        } else if (created?.uri) {
          const state = httpStatus ? 'is uploaded but may not be showing' : 'may be empty'
          result.error = { ...result.error, message: `${result.error.message} - the new track ${created.uri} ${state}${plan.old ? `, and the old one (${plan.old.uri}) is still there` : ''}, so check the tracks` }
        }
        return result
      }
      if (plan.old) {
        const removed = await removeTrack(plan.old.uri)
        if (plan.old.active === false) result.data.note = 'The old track was hidden, so the new one is hidden too.'
        if (!removed.ok) {
          result.data.note = `${result.data.note ?? `The new ${type} are showing.`} The old track ${plan.old.uri} is hidden and may still be on the video, because removing it did not work: ${removed.error.message}`
        }
      }
      return result
    },

    vimeo_replace_source: ({ videoUri, filePath }) =>
      runWith(() => client.replaceSource(filePath, videoUri), 0), // a second try would start a second version

    vimeo_upload_video: ({ filePath, name, description }) =>
      runWith(async () => {
        const uri = await client.uploadVideo(filePath, { name, description })
        return { uri, videoId: videoIdFromUri(uri) }
      }, 0),

    vimeo_move_to_folder: ({ videoId, folderId }) =>
      run(async () => {
        const code = await client.moveVideoToFolder(folderId, videoId)
        if (code !== 204) {
          throw Object.assign(new Error(`folder move returned HTTP ${code}`), { statusCode: code })
        }
        return { moved: true, httpStatus: code }
      }),

    vimeo_get_upload_status: ({ videoId }) =>
      run(async () => interpretUploadStatus(await client.getUploadStatus(videoId)))
  }
}
