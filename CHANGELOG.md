# Changelog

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
