---
name: upload-video
description: Upload brand new videos from the manifest to Vimeo, with optional folder placement. User-invoked only.
disable-model-invocation: true
argument-hint: "[--filter <substring>]"
---

# Vimeo - Upload New Video

Uploads new_video manifest rows - videos that do not yet exist in Vimeo.
Additive, not destructive, so it uses the single dry-run approval gate, not
the replace-source double gate.

## Steps

1. Run the reconcile procedure scoped to new_video rows with status pending,
plus new_video rows with status failed whose vimeo_video_id is filled
(placement-recovery candidates - the upload already happened, and step 3
resumes only the unfinished remainder - verifying the recorded id, an
optional folder move, status polling, and the terminal write-back), applying
any --filter. A new_video row can only be uploaded once, so changed rows are
never selected for upload. A changed new_video row means the Drive file was
updated after the upload already happened (a state only reachable for a row
whose vimeo_video_id is already filled) - surface it as blocked in the
dry-run plan with reason "content changed after upload - use
/vimeo:replace-source", and never upload it or mark it synced. Treat every
row reconcile marked blocked the same way, whatever the blocked reason
(including a prior upload or transcode still in progress) - blocked rows
appear in the dry-run plan with their reason and are never attempted.

2. Preflight the token. Call vimeo_whoami. On an auth_scope error, stop and
send the user to /vimeo:setup. Do not attempt any rows.

3. Partial-state check per row, BEFORE planning an upload. If the row
already has vimeo_video_id filled, the upload already happened - never
upload again. Verify with vimeo_get_video; plan only the unfinished
remainder (folder move if vimeo_folder_id is set, then status polling and
write-back). If vimeo_get_video returns not_found for a filled id, mark the
row failed with that reason, do not upload, and continue to the next row -
a human decides what happens to that id.

4. For rows with empty vimeo_video_id, download the Drive file via the
Scribe plugin's Drive tools into the plugin data working directory. Compute
the sha256. If it equals the row content_hash, set status skipped. The
skipped status is the only write a skip-unchanged row receives -
content_hash and last_synced_at stay exactly as they already are, and no
upload happens.

5. Present the dry-run plan - per row, the Drive file name and size, the
intended Vimeo title (drive_file_name minus extension), and the target
folder id or "library root". Require explicit approval before any upload.

6. On approval, per row - call vimeo_upload_video with filePath and name.
IMMEDIATELY write the returned videoId into the row's vimeo_video_id via the
Scribe plugin's Sheets tools, before polling, before the folder move. This
write is the recovery anchor that makes re-runs safe, because the upload
tool is deliberately not auto-retried. If that Sheets write-back fails after
a successful upload, STOP the entire run immediately and process no further
rows - print the returned videoId and uri in the response so the operator can
paste them into the manifest by hand. An unrecorded id is the one state that
can produce a duplicate upload.

7. If vimeo_folder_id is set, call vimeo_move_to_folder. If the move fails
after a successful upload, the row is failed with reason "uploaded ok,
folder move failed" written into notes - step 1 selects the row again on
the next run as a placement-recovery candidate, and the partial-state check
in step 3 finishes the move without re-uploading.

8. Poll vimeo_get_upload_status until ready or failed, backing off between
polls. On ready for a row that went through the pending path (step 4 computed
a fresh hash), set status synced, content_hash, last_synced_at, and the video
uri in notes. On ready for a placement-recovery row (step 3 verified an
existing vimeo_video_id), set status synced, last_synced_at, and the video uri
in notes, but leave content_hash and the row's hash semantics untouched - only
a pending-path upload computes and writes a hash. On failed, set status
failed with the uploadStatus and transcodeStatus strings as the reason,
written into notes.

   Continue to the next row after any single row fails - never abort the
whole run on one row's failure. The one deliberate exception is the failed
videoId write-back in step 6, which stops the entire run, because an
unrecorded id is the one state that can produce a duplicate upload.

9. Emit the run summary with counts - uploaded, moved, skipped-unchanged,
failed with per-row reasons. Never describe the run as clean if any row
failed. A new video needing captions or richer metadata gets ordinary
caption and metadata rows added by the operator or the Descript plugin -
this skill never invents them.

## Recovering a failed row

A terminal failed row with an EMPTY vimeo_video_id does not mean nothing
happened on Vimeo. The library creates the video record before the tus
transfer runs, so a failure partway through the upload can still have left
an incomplete video sitting in the library, orphaned because no id was ever
returned to write back.

Before resetting such a row, check the Vimeo library for a video matching
the intended title (drive_file_name minus extension). If one is present,
delete it by hand in the Vimeo UI - the plugin has no delete tool on
purpose. Only then reset the row's status to pending for a clean re-run.
Resetting without checking first risks a duplicate video in the library.
