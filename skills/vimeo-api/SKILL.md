---
name: vimeo-api
description: Background knowledge for using the Vimeo MCP tools - whoami, get video, list versions, list and upsert and delete text tracks, update metadata, replace source, upload video, move to folder, get upload status. Activates whenever a Vimeo write or read is being planned or executed.
user-invocable: false
---

# Vimeo - MCP Tool Knowledge

The bundled MCP server exposes these tools. Each returns JSON
`{ ok, data }` on success or `{ ok: false, error: { code, status, message } }`
on failure. Error codes - auth_scope, rate_limited, transient, not_found,
upload_interrupted, invalid_input, unknown.

- vimeo_whoami - no args. Confirms the token works. Run before any write. An
auth_scope error means the token is missing a required scope (public private
edit upload video_files). Send the user to /vimeo:setup.

The server's token comes from a resolution chain - direct config token,
then a 1Password secret reference via the op CLI, then
~/.config/vimeo-plugin/config.toml. A "no Vimeo access token found" launch
error means none of the three is configured - route the user to
/vimeo:setup.

- vimeo_get_video - args videoId. Returns uri, name, description, language (the spoken language, when it is set), upload.status, transcode.status. Note the uri here is the video's own uri, not a version pointer - it is not a recovery anchor for source replace.

- vimeo_list_versions - args videoId. Read-only. Returns the full array of source versions, each with its own uri (a real restorable pointer like /videos/123/versions/9, distinct from the video uri), filename, created_time, filesize. The API does NOT guarantee sort order - callers must NOT assume the first element is the most recent. Before a source replace, sort all returned entries by created_time descending, build a compact snapshot of every entry as "uri|filename|created_time" (all of them, sorted newest first), and record that complete snapshot as the prior_version_ref recovery anchor. The primary pointer (genuine prior source) is the entry with the maximum created_time, never data[0] or any other array-index assumption.

- vimeo_list_texttracks - args videoId. Returns the array of tracks, each with
uri, language, type, name, active, and link (a URL of the caption file).

- vimeo_upsert_texttrack - args videoId, type (captions or subtitles),
language (BCP 47), optional name, contents (the raw text of the VTT or SRT file itself, not a file path and not base64).
SRT is sent as VTT, because Vimeo refuses SRT under most track names. To
replace a track, it adds the new one hidden, uploads the contents, shows it, and
then removes the old track of the same language and type. If anything fails before that,
the old captions are still there and showing, and the error says what is left.
If the error says that Vimeo may have made a new empty track, list the tracks
before you run it again.
A note in the result is something to tell the user. Either the old track was
hidden, so viewers do not see the new captions either, or the new captions show
and Vimeo would not remove the old track (that needs a token with the delete scope). Idempotent at the workflow level via the
manifest hash, not inside the tool.

- vimeo_delete_texttrack - args trackUri. Only used during explicit
reconciliation of a removed language.

- vimeo_update_video_metadata - args videoId, optional name, optional
description.

- vimeo_replace_source - args videoUri (like /videos/123), filePath (the full local
path of a video file already downloaded via Scribe). Creates a new version and performs a
resumable upload. Destructive. Only call after the double-confirmation gate
and after the prior version reference is written to the manifest. Save the
captions first and put them back after, because Vimeo drops them.

- vimeo_upload_video - args filePath (full local path already downloaded via
Scribe), name, optional description. Creates a brand new video via resumable
tus and returns uri plus videoId. Deliberately NOT auto-retried - a
timed-out call may still have created the video, so the workflow writes
vimeo_video_id back to the manifest immediately on success and re-runs go
through the partial-state check instead of calling this tool twice.

- vimeo_move_to_folder - args videoId, folderId. Places an existing video
into a Vimeo folder (project) via PUT /me/projects/{folderId}/videos/{videoId}.
Idempotent, safe to retry. Requires the edit scope per the live API
reference (the bundled 2023 spec file wrongly says interact; if a
correctly scoped token still gets auth_scope here, add interact and
retry).

- vimeo_get_upload_status - args videoId. Returns ready and failed booleans
plus the raw uploadStatus and transcodeStatus strings. Poll after a replace
or a new-video upload until ready true or failed true. On failed, report
the uploadStatus and transcodeStatus strings as the reason.

## Caption type rule

Use type captions when the file represents spoken dialogue for the same
language as the audio. Use type subtitles for translations into other
languages. The manifest asset_type is always caption regardless; the Vimeo
type is decided per row from the language relative to the video's spoken
language. The video's spoken language comes from the manifest row, or from
vimeo_get_video if the row does not state it. When unsure, default to subtitles
for non-source languages.
