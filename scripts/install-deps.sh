#!/usr/bin/env bash
set -euo pipefail

# The MCP server runs from the persistent plugin data dir (see .mcp.json), so
# its source AND its node_modules must live there - not in the plugin root,
# which is read-only-ish, gitignores node_modules, and is replaced on update.
# This hook syncs the server source into the data dir and installs deps there.
SRC="${CLAUDE_PLUGIN_ROOT}/servers/vimeo-mcp"
DEST="${CLAUDE_PLUGIN_DATA:-$HOME/.claude/plugins/data/vimeo}/vimeo-mcp"

mkdir -p "$DEST/lib"

# Two sessions that start together must not install into the same folder. A lock older
# than ten minutes was left by a session that was killed.
LOCK="${DEST%/vimeo-mcp}/.install.lock"
if [ -n "$(find "$LOCK" -prune -mmin +10 2>/dev/null)" ]; then rmdir "$LOCK" 2>/dev/null || true; fi
if ! mkdir "$LOCK" 2>/dev/null && [ -d "$LOCK" ]; then
  echo "vimeo-mcp: another session is installing. If none is, remove $LOCK and open the session again" >&2
  exit 0
fi
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT

# Always sync the runtime source (not node_modules, not tests) so a plugin
# update is reflected on the next session start.
cp "$SRC/index.js" "$DEST/index.js"
cp "$SRC"/lib/*.js "$DEST/lib/"

# Install deps in DEST only when package.json or package-lock.json changed
# vs the DEST copies, or when node_modules is missing.
# npm ci requires the lockfile to be present and in sync with package.json.
if ! diff -q "$SRC/package.json" "$DEST/.package.json.upstream" >/dev/null 2>&1 \
   || ! diff -q "$SRC/package-lock.json" "$DEST/package-lock.json" >/dev/null 2>&1 \
   || [ ! -d "$DEST/node_modules" ]; then
  cp "$SRC/package.json" "$DEST/package.json"
  rm -f "$DEST/.package.json.upstream" # back only after npm ci has worked, so a killed install is done again
  cp "$SRC/package-lock.json" "$DEST/package-lock.json"
  # The data dir carries no test/ dir, and bare `node --test` with zero test
  # files exits 0 - so neutralize the test script here, or `npm test` run at
  # the runtime location reports green having executed nothing. The pristine
  # upstream copy above keeps the change-detection diff honest.
  node -e 'const fs=require("fs");const f=process.argv[1];const p=JSON.parse(fs.readFileSync(f,"utf8"));p.scripts.test="echo \"no tests here - run npm test from the source repo servers/vimeo-mcp\" && exit 1";fs.writeFileSync(f,JSON.stringify(p,null,2)+"\n")' "$DEST/package.json"
  ( cd "$DEST" && npm ci --omit=dev --ignore-scripts --silent ) || {
    rm -f "$DEST/package.json" "$DEST/package-lock.json"
    echo "vimeo-mcp dependency install failed; the Vimeo MCP server will be unavailable this session - re-open the session to retry" >&2
    exit 0
  }
  cp "$SRC/package.json" "$DEST/.package.json.upstream"
fi
