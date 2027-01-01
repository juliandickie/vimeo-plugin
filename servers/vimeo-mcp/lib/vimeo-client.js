import { accessSync, constants, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute } from 'node:path'

const require = createRequire(import.meta.url)

// Path-segment and file-path shape guards. Ids are interpolated straight
// into request paths, so anything that is not digits-only must be rejected
// before it can restructure the URL. statusCode 400 classifies as
// invalid_input in the tools layer - no retries.
function assertDigitsOnlyId (value, label) {
  // A number too large for JavaScript is rounded, and would name another video.
  if ((typeof value !== 'string' && !Number.isSafeInteger(value)) || !/^\d+$/.test(String(value))) {
    throw Object.assign(
      new Error(`${label} must be a digits-only id, got ${JSON.stringify(String(value).slice(0, 100))}`),
      { statusCode: 400 }
    )
  }
}

const VIDEO_FILE = /\.(mp4|m4v|mov|qt|mkv|webm|avi|divx|wmv|asf|flv|f4v|mpe?g|m2v|m2ts|mts|ts|3gp|3g2|ogv|mxf|vob|dv)$/i

// Everything that can be wrong with the file is found here, because a failure after the library
// has started leaves an unfinished version on a live video. Returns a check that the file is
// still the same, to run after the upload.
function assertVideoFile (value) {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw Object.assign(
      new Error('filePath must be a non-empty local file path'),
      { statusCode: 400 }
    )
  }
  const refuse = (why) => { throw Object.assign(new Error(`filePath ${why}: ${value}`), { statusCode: 400 }) }
  // The server runs in its own folder, so a relative path could name another file there.
  if (!isAbsolute(value)) refuse('must be a full path')
  const file = statSync(value, { throwIfNoEntry: false })
  if (!file?.isFile() || file.size === 0) refuse('is not a file with anything in it')
  if (!VIDEO_FILE.test(realpathSync(value))) refuse('has no video ending in its name, such as .mp4. If it is a video, save it with its ending')
  try { accessSync(value, constants.R_OK) } catch { refuse('cannot be read') }
  return () => {
    const now = statSync(value, { throwIfNoEntry: false })
    return now?.size === file.size && now.mtimeMs === file.mtimeMs
  }
}

const TRACK_URI = /^\/videos\/\d+\/texttracks\/\d+$/

function assertUriShape (value, label, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw Object.assign(
      new Error(`${label} has an unexpected shape, got ${JSON.stringify(String(value).slice(0, 100))}`),
      { statusCode: 400 }
    )
  }
}

export function createDefaultClient (config) {
  const pkg = require('@vimeo/vimeo')
  const Vimeo = pkg.Vimeo
  return new Vimeo(config.clientId || '', config.clientSecret || '', config.accessToken)
}

export class VimeoClient {
  constructor (config, clientFactory = createDefaultClient) {
    this._client = clientFactory(config)
    this._token = config.accessToken
    this._timeoutMs = config.timeoutMs ?? 60_000
    this._stallMs = config.stallMs ?? 600_000
  }

  _request (options) {
    return new Promise((resolve, reject) => {
      // The library never calls back when an answer is cut off.
      const timer = setTimeout(() => reject(new Error('Vimeo gave no answer, so it is not known whether this was done')), this._timeoutMs)
      this._client.request(options, (err, body, statusCode, headers) => {
        clearTimeout(timer)
        if (!err && statusCode >= 300) err = new Error(`unexpected answer from Vimeo, HTTP ${statusCode}`)
        if (err) {
          const e = new Error(typeof err === 'string' ? err : ((err && err.message) || 'request failed'))
          e.statusCode = statusCode || (err && err.statusCode) || null
          return reject(e)
        }
        resolve({ body, statusCode, headers })
      })
    })
  }

  // Vimeo gives 25 records a page unless asked for more.
  async _list (path) {
    const all = []
    for (let page = 1; ; page++) {
      const { body } = await this._request({ path: page === 1 ? path : `${path}&page=${page}`, method: 'GET' })
      // Read as empty, an odd answer would hide a track that exists.
      if (!Array.isArray(body?.data)) throw new Error(`Vimeo gave no list for ${path}`)
      all.push(...body.data)
      if (!body.paging?.next || body.data.length === 0) return all
      if (page === 100) throw new Error(`Vimeo's list for ${path} does not end`)
    }
  }

  async whoami () {
    const res = await this._request({ path: '/me?fields=uri,name', method: 'GET' })
    return res.body
  }

  async getVideo (videoId) {
    assertDigitsOnlyId(videoId, 'videoId')
    const res = await this._request({
      path: `/videos/${videoId}?fields=uri,name,description,language,upload.status,transcode.status`,
      method: 'GET'
    })
    return res.body
  }

  async listVersions (videoId) {
    assertDigitsOnlyId(videoId, 'videoId')
    return this._list(`/videos/${videoId}/versions?fields=uri,filename,created_time,filesize&per_page=100`)
  }

  async listTextTracks (videoId) {
    assertDigitsOnlyId(videoId, 'videoId')
    return this._list(`/videos/${videoId}/texttracks?per_page=100`)
  }

  async createTextTrack (videoId, { type, language, name, active }) {
    assertDigitsOnlyId(videoId, 'videoId')
    const res = await this._request({
      path: `/videos/${videoId}/texttracks`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      query: { type, language, name: name || language, ...(active !== undefined && { active }) }
    })
    return res.body
  }

  async showTextTrack (trackUri) {
    assertUriShape(trackUri, 'trackUri', TRACK_URI)
    const res = await this._request({
      path: trackUri,
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      query: { active: true }
    })
    return res.body
  }

  async uploadTextTrackFile (uploadLink, contents) {
    if (typeof uploadLink !== 'string' || !uploadLink.startsWith('https://captions.cloud.vimeo.com/')) {
      throw Object.assign(new Error('invalid or unexpected texttrack upload link'), { statusCode: 400 })
    }
    if (typeof contents !== 'string' || contents.length === 0) {
      throw Object.assign(new Error('empty caption contents - refusing to upload an empty track'), { statusCode: 400 })
    }
    const host = 'captions.cloud.vimeo.com'
    const res = await this._request({
      hostname: host,
      path: uploadLink.replace(`https://${host}/`, ''),
      method: 'PUT',
      headers: { Authorization: 'bearer ' + this._token, 'Content-Type': 'text/plain' },
      body: contents
    }).catch((err) => {
      // The file is stored, and only the text of the answer was not JSON.
      if (err.statusCode >= 200 && err.statusCode < 300) return err
      throw err
    })
    return res.statusCode
  }

  async deleteTextTrack (trackUri) {
    assertUriShape(trackUri, 'trackUri', TRACK_URI)
    const res = await this._request({ path: trackUri, method: 'DELETE' })
    return res.statusCode
  }

  async updateMetadata (videoId, { name, description }) {
    assertDigitsOnlyId(videoId, 'videoId')
    if ((name !== undefined && (typeof name !== 'string' || !name.trim())) || (description !== undefined && typeof description !== 'string')) {
      throw Object.assign(new Error('name must be text and not empty, and description must be text'), { statusCode: 400 })
    }
    const query = {}
    if (name !== undefined) query.name = name
    if (description !== undefined) query.description = description
    if (Object.keys(query).length === 0) {
      throw Object.assign(new Error('give a name or a description to change'), { statusCode: 400 })
    }
    const res = await this._request({ path: `/videos/${videoId}`, method: 'PATCH', query })
    return res.body
  }

  // One upload, by whichever library call `start` makes.
  _upload (filePath, start) {
    const isUnchanged = assertVideoFile(filePath)
    return new Promise((resolve, reject) => {
      let timer
      // A dead connection, or a file that got shorter, goes quiet and never calls back.
      const alive = () => {
        clearTimeout(timer)
        timer = setTimeout(() => reject(new Error('the upload made no progress for ten minutes, so look at the video in Vimeo')), this._stallMs)
      }
      alive()
      start(
        (uri) => {
          clearTimeout(timer)
          if (isUnchanged()) resolve(uri)
          else reject(new Error(`the file changed during the upload, so ${uri} may be wrong or cut short - upload it again`))
        },
        alive,
        (err) => {
          clearTimeout(timer)
          reject(new Error(typeof err === 'string' ? err : ((err && err.message) || 'upload failed')))
        }
      )
    })
  }

  replaceSource (filePath, videoUri) {
    assertUriShape(videoUri, 'videoUri', /^\/videos\/\d+$/)
    return this._upload(filePath, (...callbacks) => this._client.replace(filePath, videoUri, {}, ...callbacks))
  }

  uploadVideo (filePath, { name, description } = {}) {
    const params = {}
    if (name !== undefined) params.name = name
    if (description !== undefined) params.description = description
    return this._upload(filePath, (...callbacks) => this._client.upload(filePath, params, ...callbacks))
  }

  async moveVideoToFolder (folderId, videoId) {
    assertDigitsOnlyId(folderId, 'folderId')
    assertDigitsOnlyId(videoId, 'videoId')
    const res = await this._request({
      path: `/me/projects/${folderId}/videos/${videoId}`,
      method: 'PUT'
    })
    return res.statusCode
  }

  async getUploadStatus (videoId) {
    assertDigitsOnlyId(videoId, 'videoId')
    const res = await this._request({
      path: `/videos/${videoId}?fields=upload.status,transcode.status`,
      method: 'GET'
    })
    return res.body
  }
}
