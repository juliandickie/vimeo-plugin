# Changelog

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
