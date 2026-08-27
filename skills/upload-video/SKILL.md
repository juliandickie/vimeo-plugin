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

1. Run the reconcile procedure scoped to new_video rows with status pending
or changed, plus new_video rows with status failed whose vimeo_video_id is
filled (placement-recovery candidates - the upload already happened and
only placement or polling remains), applying any --filter.

2. Preflight the token. Call vimeo_whoami. On an auth_scope error, stop and
send the user to /vimeo:setup. Do not attempt any rows.

3. Partial-state check per row, BEFORE planning an upload. If the row
already has vimeo_video_id filled, the upload already happened - never
upload again. Verify with vimeo_get_video; plan only the unfinished
remainder (folder move if vimeo_folder_id is set, then status polling and
write-back). If vimeo_get_video returns not_found for a filled id, mark the
row failed with that reason and do not upload - a human decides.

4. For rows with empty vimeo_video_id, download the Drive file via the
Scribe plugin's Drive tools into the plugin data working directory. Compute
the sha256. If it equals the row content_hash, set status skipped.

5. Present the dry-run plan - per row, the Drive file name and size, the
intended Vimeo title (drive_file_name minus extension), and the target
folder id or "library root". Require explicit approval before any upload.

6. On approval, per row - call vimeo_upload_video with filePath and name.
IMMEDIATELY write the returned videoId into the row's vimeo_video_id via the
Scribe plugin's Sheets tools, before polling, before the folder move. This
write is the recovery anchor that makes re-runs safe, because the upload
tool is deliberately not auto-retried.

7. If vimeo_folder_id is set, call vimeo_move_to_folder. If the move fails
after a successful upload, the row is failed with reason "uploaded ok,
folder move failed" - step 1 selects the row again on the next run as a
placement-recovery candidate, and the partial-state check in step 3
finishes the move without re-uploading.

8. Poll vimeo_get_upload_status until ready or failed, backing off between
polls. On ready, set status synced, content_hash, last_synced_at, and the
video uri in notes. On failed, set status failed with the uploadStatus and
transcodeStatus strings as the reason.

9. Emit the run summary with counts - uploaded, moved, skipped-unchanged,
failed with per-row reasons. Never describe the run as clean if any row
failed. A new video needing captions or richer metadata gets ordinary
caption and metadata rows added by the operator or the Descript plugin -
this skill never invents them.
