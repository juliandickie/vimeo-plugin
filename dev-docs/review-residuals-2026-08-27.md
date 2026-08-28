# Review Residuals - 2026-08-27

These findings were accepted to ride to a follow-up rather than block the 0.2.0 final review.

ALL FIVE RESOLVED 2026-08-28 by the residuals follow-up (branch
residuals-2026-08-28; details in dev-docs/residuals-resolution-2026-08-28.md).
Original findings kept below for the record.

- Digits-only validation guard for the folderId and videoId path segments in
  servers/vimeo-mcp/lib/vimeo-client.js moveVideoToFolder (used by
  vimeo_move_to_folder) - both are interpolated straight into the request
  path with no shape check. The same gap is inherited by the unconstrained
  filePath argument on uploadVideo and replaceSource in the same file -
  neither validates that the path is a non-empty, well-formed local path
  before handing it to the tus/replace client.
  RESOLVED - assertDigitsOnlyId and assertLocalFilePath guards, statusCode
  400 so they classify invalid_input (no retries), with guard tests.

- Structured terminal write-back parity for skills/upload-video/SKILL.md
  (steps 4, 6, 7, 8) to match the single itemized write-back block in
  skills/sync-captions/SKILL.md step 7 and skills/sync-metadata/SKILL.md
  step 7 - an explicit notes destination on the failed branch, an explicit
  statement that the skip-unchanged path in step 4 leaves content_hash and
  last_synced_at untouched, and the explicit "continue to the next row,
  never abort the whole run on a single failure" sentence the other two
  skills state outright.
  RESOLVED - steps 4, 7, and 8 now state the notes destination, the
  untouched-fields rule for skip-unchanged, and the continue-on-failure
  sentence with the step 6 unrecorded-id stop named as the one exception.

- Two test gaps in servers/vimeo-mcp/test/tools.test.js - "vimeo_upload_video
  returns uri and parsed videoId" never asserts that filePath and name
  actually reach client.uploadVideo; no test proves vimeo_move_to_folder IS
  retried on a transient failure, the mirror of "vimeo_upload_video does not
  retry a transient failure" which proves the opposite (zero retries) for
  uploads.
  RESOLVED - both tests added (pass-through assertion and the
  retries-then-succeeds mirror).

- The blocked-annotation qualifier in skills/reconcile/SKILL.md's new_video
  bullet - the "content changed after upload" blocked reason applies only to
  rows whose vimeo_video_id is already filled (a changed status is
  unreachable before a new_video row has been uploaded and synced at least
  once), but the bullet does not say so explicitly. skills/upload-video/SKILL.md
  names the blocked state in step 1 but lacks explicit exclusion rules for
  blocked rows, the way replace-source does, even though its own step 1
  selection runs through the same reconcile procedure and can encounter
  blocked new_video rows.
  RESOLVED - the reconcile bullet now states the filled-vimeo_video_id
  reachability condition, and upload-video step 1 excludes every blocked
  row explicitly, whatever the blocked reason.

- skills/upload-video/SKILL.md step 1's parenthetical gloss on
  placement-recovery candidates ("the upload already happened and only
  placement or polling remains") compresses what step 3's partial-state
  check actually resumes - verification, an optional folder move, polling,
  and the terminal write-back - into two words; worth tightening so the
  gloss matches step 3 exactly.
  RESOLVED - the gloss now lists the same four resumed items as step 3.
