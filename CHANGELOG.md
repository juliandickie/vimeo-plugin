# Changelog

## 0.2.3

- `vimeo_upsert_texttrack` puts the new captions up before it takes the old ones away. It used
  to delete first, so any failure after that left the video with no captions, and a second try
  could delete another track of the same language and report success. The new track is made
  hidden, filled, shown, and only then is the old one removed. It keeps the old name. If Vimeo
  will not remove the old track, the result says so in `note`, and the new captions are live.
  Removing it needs the `delete` scope on the token.
- `vimeo_upsert_texttrack` sends SRT captions as VTT. Vimeo refuses SRT text unless the name of
  the track ends in `.srt`, so most SRT files failed, after the old captions were deleted.
- `/vimeo:replace-source` saves the captions first and puts them back, because Vimeo drops them
  when the source is replaced.
- `vimeo_upsert_texttrack` refuses text that holds no captions, such as a file path, a
  sign-in page, or times with no words. That used to replace live captions with a success message.
- `vimeo_replace_source` and `vimeo_upload_video` take only a full path to a video file that
  can be read, with its ending (such as .mp4) in the name. An unreadable file crashed the server and left an unfinished version on the
  live video, and a relative path could name another file. A file that changes during the
  upload is an error.
- `vimeo_get_video` returns `language`, which the skills use to choose captions or subtitles.
- A refused upload says why, and is no longer called `upload_interrupted`. A redirect, no answer
  within a minute, and an upload with no progress for ten minutes are errors.
- A tool refuses an argument that it does not know, and a missing one. A title sent as
  `title` in place of `name` used to change nothing and report success.
- Text tracks and versions are read to the end of the list, and not only the first 25.
- The launcher no longer reports a killed server as a clean end. Two sessions no longer install
  into the same folder at once, and an install that was killed is done again.

## 0.2.2

New optional userConfig field vimeo_op_account - the 1Password account
sign-in address, passed to op as --account. Without it, an op CLI signed
in to more than one account fails every secret-reference read with
"multiple accounts found" (GUI-launched sessions cannot rely on OP_ACCOUNT
from the shell). Placeholder-guarded like the other env inputs; argv built
by the tested opReadArgs helper.

## 0.2.1

Token resolution chain. The launcher now resolves the Vimeo token from, in
order - the direct config token (unchanged default), a 1Password secret
reference (op://...) read via the op CLI, or
~/.config/vimeo-plugin/config.toml (access_token or op_ref, chmod 600). A
configured source that fails is a hard, named error - never a silent
fallthrough - and the resolved token value is never printed. New optional
userConfig field vimeo_token_op_ref; the direct token field is no longer
required. Setup skill documents all three methods, 1Password recommended
for teams.

## 0.2.0

Phase 2 - new-video upload. New MCP tools vimeo_upload_video (resumable tus,
deliberately not auto-retried, videoId written back to the manifest as the
recovery anchor) and vimeo_move_to_folder (PUT /me/projects). New
/vimeo:upload-video workflow with single-gate dry-run approval and a
partial-state recovery rule that never re-uploads. Manifest gains the
new_video asset type; vimeo_folder_id becomes the active placement target
for those rows. Version copies now move together per
dev-docs/release-checklist.md.

## 0.1.1

Fix - remove the redundant manifest.hooks reference to the auto-loaded
hooks/hooks.json. It caused a "Duplicate hooks file detected" load error at
session start. The SessionStart dependency-install hook is unaffected because it
still loads from the standard path.

## 0.1.0 - unreleased

Phase 1 - auth, Node MCP engine wrapping vimeo.js, Google Sheet manifest via
Scribe, multi-language caption sync, title and description sync, gated
destructive source replace, read-only reconcile.
