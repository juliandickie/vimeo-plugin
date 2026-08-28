# Residuals Resolution and Pipeline Readiness - 28 August 2026 (second session)

Autonomous follow-up session, same day as the smoke handoff. Two workstreams -
a real-pipeline readiness check (open item 1) and the review-residuals
follow-up (open item 2). Everything below was verified against live systems,
not conversation memory.

## Open item 1 - real pipeline rows - checked, blocked on content, not on us

The plugin side is fully ready; the first real row cannot exist yet because
no real, finished, Vimeo-destined export exists anywhere. Evidence, all
gathered live this session -

- Manifest Sheet (1BNKLVSxFickGKzSci_A7NyneyCEvnwfJ8o4BUaV24Bs) holds only
  the header and the synced SMOKE-20260827-01 history row. No pending rows.
- Descript iDD drive - the PSTS course lessons (the obvious first real
  course content) are mid-edit. PSTS 01-01 has a 65s composition against a
  981s source sequence and zero publishes; 01-02 through 02-01 likewise have
  no publishes. Publishing someone's work-in-progress was not an option.
- Every recent Descript publish job belongs to the social-translations
  workstream (projects 21b69b38 and bdf9663e - 60-plus language variants of
  short social clips), which is not Vimeo library content and is another
  session's work besides.
- Drive PSTS search returns only raw Camera/Screen source footage
  (multi-GB production inputs), not finished exports.
- Token chain preflight - op read resolved the 32-char PAT, GET /me returned
  HTTP 200 for the Events iDD (live_premium) account. No secret entered
  context, argv, or disk.

Also discovered, worth knowing - in this Claude Code Desktop session the
host never started the vimeo plugin MCP server (no per-session log file
under ~/Library/Caches/claude-cli-nodejs/.../mcp-logs-plugin-vimeo-vimeo,
while descript and scribe both got fresh ones at session start). A manual
stdio handshake against both the installed cache and this repo proved the
server itself healthy - initialize plus tools/list, token resolved from
1Password, all 11 tools registered. This morning's terminal session
(the smoke) loaded it fine. Conclusion - run /vimeo:upload-video from a
terminal session; the desktop session type is the variable, not the plugin.

So the first real upload waits on two things - a finished lesson published
and exported to Drive (the Descript side's naming-convention rollout owns
that), and Julian's pick of what goes first plus its target folder. The
machinery itself is proven and idle by design.

## Open item 2 - review residuals - resolved this session

All five 2026-08-27 residuals and the launcher-test residual from
2026-08-28 are resolved on branch residuals-2026-08-28. The RESOLVED
annotations sit inline in the two residual files; summary -

- vimeo-client.js gained assertDigitsOnlyId (folderId and videoId on
  moveVideoToFolder) and assertLocalFilePath (uploadVideo, replaceSource).
  Both throw statusCode 400, classifying invalid_input - rejected once,
  loudly, never retried. Guard tests assert the underlying client is never
  touched on rejection.
- tools.test.js gained the two named missing tests - upload passes filePath,
  name, and description through to the client; the folder move IS retried on
  a transient failure (the deliberate mirror of upload's zero-retry test).
- The launcher refactor followed the review's suggested shape exactly -
  findOp, makeExecOp, and makeReadConfigFile moved into resolve-token.mjs
  with injectable side effects (execFile, statSync, readFileSync, homedir,
  platform, stderrWrite); run-mcp.mjs is now a thin shell exporting an
  injectable main() that runs itself only when invoked directly.
  test/launcher.test.js (16 tests) asserts the child env receives the
  resolved token, the token never appears in argv, the server-missing check
  runs before any op read (never burn a biometric prompt), exit-code
  propagation, and every factory error shape.
- Skill prose parity - upload-video steps 1, 4, 7, 8 now state the
  placement-recovery resume list matching step 3, the untouched-fields rule
  for skip-unchanged, the notes destination on both failed branches, and
  the continue-on-failure sentence with the step 6 unrecorded-id stop named
  as the one exception. The reconcile new_video bullet states the
  filled-vimeo_video_id reachability condition for changed rows, and
  upload-video step 1 excludes every blocked row explicitly.

## Adversarial review round and its fixes

An adversarial review (Sonnet subagent, whole branch diff) returned no
blockers - it verified the token-in-child-env-never-in-argv contract, the
behavior-faithfulness of the relocated launcher logic, and the sync-throw
handling through the tools layer with its own isolated repros. Its three
should-fix findings and one nit were all landed the same session -

- The direct-invocation check missed a symlinked entry path (the ESM
  loader realpath-resolves import.meta.url while argv keeps the literal
  path), which would have made a symlinked CLAUDE_PLUGIN_ROOT exit 0
  silently. isProcessEntry() now falls back to a realpath comparison, and
  a real-subprocess regression test spawns the launcher through a symlink
  and asserts its named error.
- The digits-only guard covered one of seven id-consuming client methods.
  All seven now guard videoId (getVideo, listVersions, listTextTracks,
  createTextTrack, updateMetadata, getUploadStatus, moveVideoToFolder),
  deleteTextTrack enforces the /videos/{id}/texttracks/{id} trackUri
  shape, and replaceSource enforces the /videos/{id} videoUri shape. An
  integration test drives a real VimeoClient through makeTools and
  asserts a guard rejection surfaces as typed invalid_input with nothing
  reaching the wire.
- launcher.test.js leaked its mkdtemp directories; an after() hook now
  removes them (verified - zero vimeo-* dirs left in the OS temp dir
  after a fresh run).
- run-mcp.mjs was aligned to the codebase's no-semicolon style while it
  was already fully rewritten, and upload-video step 3 now says
  "continue to the next row" explicitly for the not_found branch.

Suite - 98/98 (was 72; guard, launcher, integration, and symlink-entry
tests added). Live verification after every launcher change - the repo
launcher passed the real stdio handshake (initialize plus tools/list, all
11 tools) through the real 1Password chain.

Still riding, deliberately -

- npm audit's 5 transitive vulnerabilities (unreachable via
  StdioServerTransport; belongs on a separate maintenance branch).
- The launcher's process.exit-after-stderr-write theory note (verified
  intact in practice; revisit only if the tried-list message grows).

No version bump - these are unreleased changes on main after merge; the next
release (0.2.3) bundles them through the full release-checklist ritual with
Julian's go.
