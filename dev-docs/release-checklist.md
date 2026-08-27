# Release Checklist

Run top to bottom for every version bump. The four version copies MUST move
together - .claude-plugin/plugin.json, .claude-plugin/marketplace.json
(plugins[0].version), servers/vimeo-mcp/package.json (with package-lock.json
resynced via `npm install --package-lock-only` - the SessionStart hook's npm
ci fails on a stale lock), and the Server constructor string in
servers/vimeo-mcp/index.js.

1. npm test from servers/vimeo-mcp - all green, never release red.
2. Re-run the API currency audit (pattern in dev-docs/api-audit-YYYY-MM-DD.md) -
   check developer.vimeo.com/api/changelog, the Developer news article, the
   deprecation register, and `npm view @vimeo/vimeo version`. Write a new dated
   audit note if anything moved.
3. Bump all four version copies. Update CHANGELOG.md.
4. Update README.md and CLAUDE.md if commands or layout changed.
5. Commit. THEN STOP - push, tag, marketplace listing updates, and cache
   reinstalls each need Julian's explicit go.
6. After his go - push, tag vX.Y.Z, update the outfit marketplace listing for
   the vimeo plugin, and reinstall so BOTH installed copies (vimeo@inline and
   vimeo@outfit) pick up the new version. Verify with `claude plugin` tooling
   or by reading ~/.claude/plugins/cache - the installed cache staying on an
   old version is a known recurring gotcha.
7. Manual smoke per docs test strategy - one disposable-video run, eyes on the
   Vimeo library UI, never an exit code, and it MUST exercise a folder move.
   The smoke has two separable jobs; do not conflate them.
   - The release smoke runs with the PRODUCTION token (the one the plugin
     actually uses day to day). Testing in production state is the point -
     this validates the release for the account that runs it.
   - Scope-documentation validation is a separate, one-time check - a
     throwaway token generated fresh from the documented scope list (all
     five) run through the same smoke, which empirically confirms the
     documented scopes suffice for a new install, folder move included
     (settling the stale vendored-spec interact claim). Optional diligence,
     not a release gate. A broad-scope production token passing the smoke
     proves nothing about the documented list - never present it as if it
     does.
