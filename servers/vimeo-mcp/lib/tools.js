import { classifyVimeoError, ERROR_CODES } from './errors.js'
import { planTextTrackUpsert } from './texttracks.js'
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
      if (RETRYABLE.has(classified.code) && attempt < retries) {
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

  return {
    vimeo_whoami: () => run(() => client.whoami()),

    vimeo_get_video: ({ videoId }) => run(() => client.getVideo(videoId)),

    vimeo_list_versions: ({ videoId }) => run(() => client.listVersions(videoId)),

    vimeo_list_texttracks: ({ videoId }) => run(() => client.listTextTracks(videoId)),

    vimeo_update_video_metadata: ({ videoId, name, description }) =>
      run(() => client.updateMetadata(videoId, { name, description })),

    vimeo_delete_texttrack: ({ trackUri }) =>
      run(() => client.deleteTextTrack(trackUri)),

    vimeo_upsert_texttrack: async ({ videoId, type, language, name, contents }) => {
      // Checked first, because the old track is deleted before the new one is uploaded.
      if (typeof contents !== 'string' || contents.trim() === '') {
        return fail(Object.assign(new Error('empty caption contents - nothing was changed'), { statusCode: 400 }))
      }
      let deleted = false
      const result = await run(async () => {
        const existing = await client.listTextTracks(videoId)
        const plan = planTextTrackUpsert(existing, { type, language })
        // Delete-before-create: if create fails after this delete, the track is
        // absent until the caller retries. Intentional - the workflow skill is
        // idempotent and re-runs failed rows (a re-run sees no existing track
        // and just creates), so no in-tool rollback is needed.
        if (plan.action === 'replace') {
          await client.deleteTextTrack(plan.existingUri)
          deleted = true
        }
        const created = await client.createTextTrack(videoId, { type, language, name })
        if (!created || typeof created.link !== 'string') {
          throw Object.assign(new Error('texttrack create response missing upload link'), { statusCode: 400 })
        }
        const code = await client.uploadTextTrackFile(created.link, contents)
        if (typeof code !== 'number' || code < 200 || code >= 300) {
          throw Object.assign(
            new Error(`texttrack upload returned HTTP ${code}`),
            { statusCode: code }
          )
        }
        return { action: deleted ? 'replace' : plan.action, trackUri: created.uri, httpStatus: code }
      })
      if (!result.ok && deleted) {
        result.error = { ...result.error, message: `${result.error.message} - the old ${language} ${type} were deleted and the video has none now, so run this again` }
      }
      return result
    },

    vimeo_replace_source: ({ videoUri, filePath }) =>
      run(() => client.replaceSource(filePath, videoUri)),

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
