# Session Handoff - 28 August 2026

Previous handoff - none (this is the first handoff file in this repo; the
running ledger for this stream lives at .superpowers/sdd/progress.md,
gitignored local, and the dated dev-docs notes chain the history).

Nothing is in flight. Everything this stream produced is landed, pushed,
tagged, listed, reinstalled, live-smoked, and eyes-on verified. The next
session inherits a clean, working pipeline.

## Goal

Get the Vimeo plugin from audited-but-idle to a complete, production-proven
Descript-to-Vimeo pipeline stage - Phase 2 new-video upload, a secure token
supply chain, and a passed end-to-end smoke against the real iDD Vimeo
library.

## State

State verified as of 2026-08-28 ~14:45 AEST against git, the Vimeo API, and
the library UI (not from conversation memory).

- vimeo-plugin - main at 47f5d1c, clean, fully pushed, tags v0.2.0 v0.2.1
  v0.2.2 all on origin. No branches, no PRs. Installed cache
  ~/.claude/plugins/cache/outfit/vimeo/0.2.2 verified; data dir resyncs via
  the SessionStart hook (its .package.json.upstream comparison also
  neutralizes the data-dir npm test script so it fails loudly).
- Shipped this stream - v0.2.0 Phase 2 (upload + folder move tools,
  /vimeo:upload-video skill, new_video manifest rows), v0.2.1 token
  resolution chain (userConfig/Keychain, 1Password op secret reference,
  ~/.config/vimeo-plugin/config.toml) hardened by a 15-finding xhigh code
  review, v0.2.2 1Password --account support. Suite 72/72.
- Plugin config (settings.json pluginConfigs, non-secret values) -
  vimeo_token_op_ref = op://Private/Vimeo iDD PAT Aug 27 Full/token,
  vimeo_op_account = instituteofdigitaldentistry.1password.com,
  manifest_sheet_id = 1BNKLVSxFickGKzSci_A7NyneyCEvnwfJ8o4BUaV24Bs.
- E2E smoke PASSED (dev-docs/smoke-run-2026-08-27.md) - upload 1221981570
  through the full 1Password chain, folder move 204, transcode complete,
  manifest row synced, eyes-on in the library UI. Julian deleted the test
  video by hand afterward (API now returns 404 for it - confirmed).
- Live artifacts that persist for future smokes - Vimeo folder "API Smoke
  Tests" (30346827), Drive folder "Vimeo Plugin Smoke Tests"
  (1Fjwew-9x5q_3Z4zDyCjui3duZRkizBny) with the 33KB test MP4, manifest Sheet
  "Vimeo Sync Manifest" with the synced SMOKE-20260827-01 row as history.
- outfit - main at 026d6b0, ai-loadout - main at 60f0c58, both clean and
  pushed. NOTE - both repos received commits from a PARALLEL session after
  my listing updates (descript v0.6.0 entries). No conflict (different
  entries); my vimeo listing changes (outfit 2d8e80f, ai-loadout de27451)
  are ancestors. Not this stream's work - leave them.
- Vimeo account facts - production token scopes are private purchased
  create edit interact upload stats video_files webhooks public (NO delete,
  deliberately compatible with archive-over-delete). A second broader token
  incl. delete exists if ever needed. The 1Password item's 128-char
  `credential` field is the CLIENT SECRET (Vimeo 401s it); the 32-char
  `token` field is the PAT - config points at /token.

## Decisions

- Token chain order env -> 1Password ref -> config file; a CONFIGURED
  source that fails is a hard named error, never a fallthrough; literal
  ${user_config...} placeholders count as absent (unset optional fields
  interpolate to the literal). Rejected - env-file storage (weakest home
  for a write-capable token; against house rules).
- Folder placement uses PUT /me/projects/{id}/videos/{id} (edit scope per
  the LIVE API reference). Rejected - the vendored 2023-12 spec's claim
  that interact is required (live docs overrule; interact survives only as
  a troubleshooting note) and the unverifiable folder_uri upload param.
- vimeo_upload_video is deliberately NOT auto-retried (duplicate-video
  risk); the manifest videoId write-back immediately after upload is the
  recovery anchor; failed rows with a filled id are placement-recovery
  candidates; changed new_video rows never re-upload (replace-source owns
  content updates).
- op timeout 25s (below the host's 30-60s MCP startup ceiling) so the
  named error beats the host's generic failure. Rejected - the original
  90s.
- config.toml parser - quoted values (both quote kinds) protect # and
  spaces and trim; bare values reject #/quotes whole with line-number
  reporting; duplicate keys last-valid-wins with quoted-empty clearing.
  Rejected - a merged single-regex "simplification" (verified to
  reintroduce the splice bug; the two-branch duplication is load-bearing).
- Catalog edits are surgical string patches, never JSON round-trips (a
  json.dump reformatted outfit's whole marketplace.json once; restored).

## Tried and failed

- claude -p child smokes died silently three times - root causes, in
  order of discovery: the /vimeo:upload-video guardrail correctly refusing
  prose invocation (fix - the child prompt BEGINS with the literal slash
  command), a child session's first Bash tool call hanging fatally
  (sandboxed or not; fix - precompute everything shell-side and forbid the
  child Bash), and plain -p stdout being unreliable (fix - stream-json
  capture, read the result event; child transcripts under
  ~/.claude/projects/<cwd-slug>/ have the real story).
- First smoke attempt 401'd (error 8003) because the op ref pointed at the
  item's `credential` field - the client secret, not the PAT.
- Browser eyes-on initially drove the wrong Chrome (extension connected to
  a logged-out instance); switch_browser let Julian connect "Julian iDD".
- The vendored OpenAPI spec is NOT trustworthy for scopes - check
  developer.vimeo.com live (the interact misdirection cost a full
  fix-and-revert cycle).

## Julian's feedback this session

- "maybe you need to read into the https://developer.vimeo.com/api/reference"
  - live vendor docs over vendored snapshots; he was right.
- "I don't think storing it deep inside the plug-in fall structure is the
  best way" - led to the 1Password chain (though the actual mechanism was
  Keychain, not plugin-folder storage - worth stating plainly next time).
- "You were testing the Vimeo session in the wrong chrome browser."
- Wants thorough multi-angle code review before landing security-adjacent
  work - it caught 15 confirmed findings after two clean review rounds.

## Recipes and footguns

- Release ritual - dev-docs/release-checklist.md. FOUR version copies plus
  the lockfile move together; smoke with the production token AND must
  exercise a folder move.
- No-secret API checks - op read piped into curl -K - (config on stdin);
  the token never enters context, argv, or disk. Multi-account op needs
  --account or it fails "multiple accounts found".
- Scribe file uploads only read from ~/.workspace-mcp/attachments; Scribe
  org must be iDD (~/.workspace-mcp/switch.sh status).
- Nested claude -p children - see the Tried-and-failed gotchas; full notes
  in memory (reference-nested-claude-p-children).
- Plugin userConfig - set via `claude plugin install vimeo@outfit --config
  key=value` (sensitive values -> Keychain; refs/ids are non-secret and
  safe in the command).

## Open work, ranked

1. Wire the real pipeline - the Descript plugin (or operators) start
   inserting real manifest rows; first real course upload through
   /vimeo:upload-video. Everything is configured; nothing blocks.
2. Riding review residuals - dev-docs/review-residuals-2026-08-27.md and
   -2026-08-28.md (launcher test refactor with injected spawn, npm audit
   maintenance branch, structured terminal write-back parity for
   upload-video, blocked-row handling prose, two test gaps).
3. Phase 3 scoping - dev-docs/phase3-scoping-brief.md holds five decisions
   for Julian (folder taxonomy, showcases, bulk reorg, reconcile reports,
   Enterprise AI API check).
4. 1Password hygiene - consider moving the Vimeo item from the Private
   vault to a shared iDD vault (team rotation story), and fixing the item
   so the concealed field holds the actual PAT.

## Questions Julian needs to answer

- Phase 3 scoping brief - the five decisions above, whenever Phase 3
  matters.
- Should the Vimeo 1Password item move to a shared team vault?
