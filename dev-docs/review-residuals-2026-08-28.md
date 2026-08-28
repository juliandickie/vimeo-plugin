# Review Residuals - 28 August 2026 (0.2.1 final review)

Accepted to ride at the 0.2.1 final review; each is deliberate, not forgotten.

- Launcher wiring has no automated tests. scripts/run-mcp.mjs (~100 lines of
  glue) is exercised only by live failure-shape checks recorded in the task
  reports. The security-critical line - the child env receiving the resolved
  token - is asserted by no test. Follow-up shape suggested by review - move
  findOp and makeReadConfigFile into resolve-token.mjs and inject spawn so
  the child env can be asserted.
  RESOLVED 2026-08-28 by the residuals follow-up (branch
  residuals-2026-08-28) - exactly the review's shape. findOp, makeExecOp,
  and makeReadConfigFile moved to resolve-token.mjs with injectable side
  effects; run-mcp.mjs exports an injectable main(); test/launcher.test.js
  (16 tests) asserts the child env token line, the token-never-in-argv
  contract, the no-op-read-before-server-check ordering, exit-code
  propagation, and the factory error shapes. Live handshake re-verified
  after the refactor (initialize plus tools/list, token via op).

- npm audit reports 5 transitive vulnerabilities in the server dependency
  tree (hono, @hono/node-server, ip-address via express-rate-limit,
  body-parser, fast-uri via ajv). Review assessed all five as unreachable -
  this server uses StdioServerTransport only and never loads the SDK's HTTP
  transport stack. Fixing means a lockfile change that must stay in sync
  with the SessionStart hook's npm ci, so it belongs on a separate
  maintenance branch, not a release commit.

- Bare (unquoted) config values cannot contain # or quote characters.
  RESOLVED by the post-review fix wave (f6776ca) - such lines are now
  rejected whole and reported by line number, never truncated or accepted.

- process.exit(1) after process.stderr.write in the launcher is async-lossy
  in theory on macOS pipes; verified intact in practice for these small
  writes. If the tried-list message ever grows large, switch to
  process.exitCode = 1 and a natural exit.
