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

function findOp(env) {
  const candidates = (env.PATH || '').split(delimiter).filter(Boolean)
    .map((d) => join(d, 'op'))
    .concat(['/opt/homebrew/bin/op', '/usr/local/bin/op']);
  for (const p of candidates) {
    try { if (existsSync(p)) return p; } catch {}
  }
  return null;
}

function makeExecOp(env) {
  return (ref) => new Promise((resolve, reject) => {
    const op = findOp(env);
    if (!op) {
      return reject(new Error(
        `1Password CLI (op) not found for secret reference ${ref} - install it (brew install 1password-cli) or use another token method`
      ));
    }
    execFile(op, ['read', '--no-newline', ref], { timeout: 90000 }, (err, stdout, stderr) => {
      if (err) {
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
    try {
      const mode = statSync(p).mode & 0o777;
      if (mode & 0o077) {
        process.stderr.write(`vimeo-mcp launcher: ${p} is readable by group or others - run chmod 600 on it.\n`);
      }
    } catch {}
    return parseConfigLines(text);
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
