import { statSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

// Path-segment and file-path shape guards. Ids are interpolated straight
// into request paths, so anything that is not digits-only must be rejected
// before it can restructure the URL. statusCode 400 classifies as
// invalid_input in the tools layer - no retries.
function assertDigitsOnlyId (value, label) {
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d+$/.test(String(value))) {
    throw Object.assign(
      new Error(`${label} must be a digits-only id, got ${JSON.stringify(String(value).slice(0, 100))}`),
      { statusCode: 400 }
    )
  }
}

function assertLocalFilePath (value) {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw Object.assign(
      new Error('filePath must be a non-empty local file path'),
      { statusCode: 400 }
    )
  }
  // Checked here, because the library makes the new version before it reads the file.
  const file = statSync(value, { throwIfNoEntry: false })
  if (!file?.isFile() || file.size === 0) {
    throw Object.assign(new Error(`filePath is not a file with anything in it: ${value}`), { statusCode: 400 })
  }
}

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
  }

  _request (options) {
    return new Promise((resolve, reject) => {
      this._client.request(options, (err, body, statusCode, headers) => {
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
    const res = await this._request({ path, method: 'GET' })
    const data = (res.body && res.body.data) || []
    if (res.body && res.body.total > data.length) {
      throw new Error(`Vimeo gave ${data.length} of ${res.body.total} records for ${path}, so the list is not complete`)
    }
    return data
  }

  async whoami () {
    const res = await this._request({ path: '/me?fields=uri,name', method: 'GET' })
    return res.body
  }

  async getVideo (videoId) {
    assertDigitsOnlyId(videoId, 'videoId')
    const res = await this._request({
      path: `/videos/${videoId}?fields=uri,name,description,upload.status,transcode.status`,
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

  async createTextTrack (videoId, { type, language, name }) {
    assertDigitsOnlyId(videoId, 'videoId')
    const res = await this._request({
      path: `/videos/${videoId}/texttracks`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      query: { type, language, name: name || language }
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
    })
    return res.statusCode
  }

  async deleteTextTrack (trackUri) {
    assertUriShape(trackUri, 'trackUri', /^\/videos\/\d+\/texttracks\/\d+$/)
    const res = await this._request({ path: trackUri, method: 'DELETE' })
    return res.statusCode
  }

  async updateMetadata (videoId, { name, description }) {
    assertDigitsOnlyId(videoId, 'videoId')
    const query = {}
    if (name !== undefined) query.name = name
    if (description !== undefined) query.description = description
    if (Object.keys(query).length === 0) {
      throw Object.assign(new Error('give a name or a description to change'), { statusCode: 400 })
    }
    const res = await this._request({ path: `/videos/${videoId}`, method: 'PATCH', query })
    return res.body
  }

  replaceSource (filePath, videoUri) {
    assertLocalFilePath(filePath)
    assertUriShape(videoUri, 'videoUri', /^\/videos\/\d+$/)
    return new Promise((resolve, reject) => {
      this._client.replace(
        filePath,
        videoUri,
        {},
        (uri) => resolve(uri),
        () => {},
        (err) => reject(new Error(typeof err === 'string' ? err : ((err && err.message) || 'replace failed')))
      )
    })
  }

  uploadVideo (filePath, { name, description } = {}) {
    assertLocalFilePath(filePath)
    const params = {}
    if (name !== undefined) params.name = name
    if (description !== undefined) params.description = description
    return new Promise((resolve, reject) => {
      this._client.upload(
        filePath,
        params,
        (uri) => resolve(uri),
        () => {},
        (err) => reject(new Error(typeof err === 'string' ? err : ((err && err.message) || 'upload failed')))
      )
    })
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
