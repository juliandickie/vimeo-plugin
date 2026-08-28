# Vimeo Plugin - AI Agent Context File

## What This Plugin Does

Pushes Descript exports from Google Drive into the existing iDD Vimeo library.
Owns a bundled Node MCP server wrapping vimeo.js and skill prose. Delegates all
Google access to the Scribe plugin by capability reference. Shares the manifest
Google Sheet with the sibling Descript plugin as the only integration seam.

## Repo Layout Rules

Component dirs are at plugin root - skills, servers, hooks, scripts.
.claude-plugin holds only plugin.json. Use ${CLAUDE_PLUGIN_ROOT} for paths.
docs is gitignored and local-only by owner request - the design spec and plan
live there. dev-docs is tracked - dated, additive development logs (API audits,
gap notes) that must survive across machines.

## Build and Test

Server is ESM Node. From servers/vimeo-mcp run npm test (node --test).
Four deterministic helper modules are unit tested (errors, hash, status,
texttracks). The vimeo-client adapter and the tools layer are tested with an
injected fake/recording client. An index wiring test confirms the server
registers all expected tools. scripts/resolve-token.mjs is a fifth tested
module - the token resolution chain plus the launcher-side factories
(findOp, makeExecOp, makeReadConfigFile), Node built-ins only, no npm
install required, all side effects injectable. scripts/run-mcp.mjs is a
thin shell exporting an injectable main(); test/launcher.test.js asserts
its wiring, including the security-critical contract that the child env
receives the resolved token and argv never does. Both scripts' tests live
in servers/vimeo-mcp/test/, importing across the package boundary by
relative path, so the tested-module list is no longer just the original
four helpers. No manual npm install is needed - the SessionStart hook
installs dependencies into the plugin data dir automatically.

## Versioning

MAJOR breaking skill or tool changes, MINOR new skills or tools, PATCH fixes.
Version bumps follow dev-docs/release-checklist.md - four version copies plus
the lockfile move together.

## Scope

Phase 1 and Phase 2 are implemented - auth, engine, manifest, captions,
metadata, source replace, reconcile, and new-video upload with folder
placement. Phase 3 (folders and showcases management) is future work. See
docs/superpowers/specs for the design spec.
