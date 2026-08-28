#!/usr/bin/env node
// Launcher for the Vimeo MCP server.
//
// WHY this file exists: .mcp.json args interpolation guarantees ${CLAUDE_PLUGIN_ROOT}
// but NOT ${CLAUDE_PLUGIN_DATA}. The data dir (where node_modules live) is only safe
// to use in the env block. So this tiny launcher - which needs NO third-party deps -
// lives in the plugin root and reads VIMEO_MCP_DATA from env, then spawns the real
// server from the data dir where @modelcontextprotocol/sdk and @vimeo/vimeo are installed.
//
// It also resolves the Vimeo access token through the chain (env, 1Password, config
// file) before spawning, so the server always receives VIMEO_ACCESS_TOKEN directly.

import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { env, execPath, exit } from 'node:process';
import { configPath, parseConfigLines, resolveToken } from './resolve-token.mjs';

// Kept well below the MCP host's own server-startup deadline (~30-60s), so a
// hung op read (locked vault, unanswered approval prompt) surfaces as OUR
// named error instead of the host's generic connection failure.
const OP_TIMEOUT_MS = 25000;
const isWindows = process.platform === 'win32';

const dataDir = env.VIMEO_MCP_DATA;
if (!dataDir) {
  process.stderr.write(
    'vimeo-mcp launcher: VIMEO_MCP_DATA is not set. ' +
    'The host should inject it via the .mcp.json env block. ' +
    'Cannot locate the server - aborting.\n'
  );
  exit(1);
}

const serverPath = join(dataDir, 'vimeo-mcp', 'index.js');
// Cheap check BEFORE token resolution, which can pop an interactive
// 1Password approval - never burn a biometric prompt for a missing server.
if (!existsSync(serverPath)) {
  process.stderr.write(
    `vimeo-mcp launcher: server not installed at ${serverPath} yet. ` +
    'The SessionStart hook installs it - if this session just started, ' +
    'let the hook finish and start a new session.\n'
  );
  exit(1);
}

function isExecutableFile (p) {
  try {
    const st = statSync(p);
    if (!st.isFile()) return false;
    return isWindows || (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function findOp(env) {
  const names = isWindows
    ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
        .map((ext) => 'op' + ext.toLowerCase()).concat(['op'])
    : ['op'];
  const dirs = (env.PATH || '').split(delimiter).filter(Boolean);
  const candidates = [];
  for (const d of dirs) {
    for (const n of names) candidates.push(join(d, n));
  }
  if (!isWindows) candidates.push('/opt/homebrew/bin/op', '/usr/local/bin/op');
  for (const p of candidates) {
    if (isExecutableFile(p)) return p;
  }
  return null;
}

function makeExecOp(env) {
  return (ref) => new Promise((resolve, reject) => {
    if (!/^op:\/\//.test(String(ref))) {
      return reject(new Error(
        `invalid 1Password secret reference "${String(ref).slice(0, 100)}" - it must start with op:// (check the configured value)`
      ));
    }
    const op = findOp(env);
    if (!op) {
      const hint = isWindows
        ? 'install the 1Password CLI and make sure op is on PATH'
        : 'install it (brew install 1password-cli)';
      return reject(new Error(
        `1Password CLI (op) not found for secret reference ${ref} - ${hint}, or use another token method`
      ));
    }
    execFile(op, ['read', '--no-newline', '--', ref], { timeout: OP_TIMEOUT_MS }, (err, stdout, stderr) => {
      if (err) {
        if (err.killed) {
          return reject(new Error(
            `op read timed out after ${OP_TIMEOUT_MS / 1000}s for ${ref} - was a 1Password approval prompt waiting? Unlock 1Password, approve, and start a new session.`
          ));
        }
        const detail = String(stderr || '').trim() || String(err.message || '').trim() || 'unknown error';
        return reject(new Error(`op read failed for ${ref} - ${detail.slice(0, 300)}`));
      }
      resolve(stdout);
    });
  });
}

function makeReadConfigFile(env) {
  return () => {
    const p = configPath(env, homedir());
    let text;
    try {
      text = readFileSync(p, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw new Error(`config file at ${p} exists but cannot be read (${e.code}) - fix its permissions or remove it`);
    }
    if (!isWindows) {
      try {
        const mode = statSync(p).mode & 0o777;
        if (mode & 0o077) {
          process.stderr.write(`vimeo-mcp launcher: ${p} is accessible by group or others - run chmod 600 on it.\n`);
        }
      } catch {}
    }
    const skipped = [];
    const parsed = parseConfigLines(text, skipped);
    for (const n of skipped) {
      process.stderr.write(`vimeo-mcp launcher: ${p} line ${n} ignored (malformed value - check its quoting).\n`);
    }
    return parsed;
  };
}

let resolved;
try {
  resolved = await resolveToken({
    env,
    execOp: makeExecOp(env),
    readConfigFile: makeReadConfigFile(env)
  });
} catch (e) {
  process.stderr.write(`vimeo-mcp launcher: ${e.message}\n`);
  exit(1);
}
if (resolved.source !== 'env') {
  process.stderr.write(`vimeo-mcp launcher: Vimeo token resolved from ${resolved.source}.\n`);
}

const child = spawn(execPath, [serverPath], {
  stdio: 'inherit',
  env: { ...env, VIMEO_ACCESS_TOKEN: resolved.token }
});

child.on('error', (e) => {
  process.stderr.write(`vimeo-mcp launcher: failed to start server at ${serverPath}: ${e.message}\n`);
  exit(1);
});

child.on('exit', (code) => {
  exit(code == null ? 0 : code);
});
