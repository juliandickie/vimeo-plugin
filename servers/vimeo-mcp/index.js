import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js'
import { fileURLToPath } from 'node:url'
import { realpathSync } from 'node:fs'
import { VimeoClient } from './lib/vimeo-client.js'
import { makeTools } from './lib/tools.js'

const TOOL_SCHEMAS = [
  { name: 'vimeo_whoami', description: 'Return the authenticated Vimeo account. Use as a precondition check.', inputSchema: { type: 'object', properties: {} } },
  { name: 'vimeo_get_video', description: 'Get a video name, description, upload and transcode status.', inputSchema: { type: 'object', properties: { videoId: { type: 'string' } }, required: ['videoId'] } },
  { name: 'vimeo_list_versions', description: 'List the source versions of a video. Read-only. Each version has its own uri (distinct from the video uri), filename, created_time, filesize. Use before a source replace to record the recovery anchor.', inputSchema: { type: 'object', properties: { videoId: { type: 'string' } }, required: ['videoId'] } },
  { name: 'vimeo_list_texttracks', description: 'List text tracks for a video.', inputSchema: { type: 'object', properties: { videoId: { type: 'string' } }, required: ['videoId'] } },
  { name: 'vimeo_update_video_metadata', description: 'Update title and description on a video.', inputSchema: { type: 'object', properties: { videoId: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' } }, required: ['videoId'] } },
  { name: 'vimeo_delete_texttrack', description: 'Delete a text track by its uri.', inputSchema: { type: 'object', properties: { trackUri: { type: 'string' } }, required: ['trackUri'] } },
  { name: 'vimeo_upsert_texttrack', description: 'Create or replace the text track for a language. contents is the text of the VTT or SRT file. The old track stays until the new one is up.', inputSchema: { type: 'object', properties: { videoId: { type: 'string' }, type: { type: 'string' }, language: { type: 'string' }, name: { type: 'string' }, contents: { type: 'string' } }, required: ['videoId', 'type', 'language', 'contents'] } },
  { name: 'vimeo_replace_source', description: 'Replace the source file of an existing video via a new version and resumable upload. Destructive. Vimeo also drops the captions of the video, so save them first and put them back.', inputSchema: { type: 'object', properties: { videoUri: { type: 'string' }, filePath: { type: 'string' } }, required: ['videoUri', 'filePath'] } },
  { name: 'vimeo_upload_video', description: 'Upload a brand new video from a local file via resumable tus. Returns the new video uri and videoId. Deliberately not auto-retried - re-check the manifest row before re-running so a timed-out-but-created upload is not duplicated.', inputSchema: { type: 'object', properties: { filePath: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' } }, required: ['filePath', 'name'] } },
  { name: 'vimeo_move_to_folder', description: 'Place an existing video into a Vimeo folder (project) via PUT /me/projects/{folderId}/videos/{videoId}.', inputSchema: { type: 'object', properties: { videoId: { type: 'string' }, folderId: { type: 'string' } }, required: ['videoId', 'folderId'] } },
  { name: 'vimeo_get_upload_status', description: 'Report whether the latest upload and transcode are complete.', inputSchema: { type: 'object', properties: { videoId: { type: 'string' } }, required: ['videoId'] } }
]

export function buildServer (config, clientFactory) {
  const client = clientFactory
    ? new VimeoClient(config, clientFactory)
    : new VimeoClient(config)
  const tools = makeTools(client)
  const server = new Server(
    { name: 'vimeo', version: '0.2.3' },
    { capabilities: { tools: {} } }
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOL_SCHEMAS }))

  server.setRequestHandler(CallToolRequestSchema, async (req) =>
    callTool(tools, req.params.name, req.params.arguments || {})
  )

  return { server, toolNames: TOOL_SCHEMAS.map((t) => t.name) }
}

// The SDK does not check arguments against the schema. Without this, a title sent
// as `title` in place of `name` changes nothing and reports success.
function argumentProblem (name, args) {
  const { properties, required = [] } = TOOL_SCHEMAS.find((t) => t.name === name)?.inputSchema ?? {}
  if (!properties) return null
  const unknown = Object.keys(args).filter((k) => !Object.hasOwn(properties, k))
  if (unknown.length) return `${name} does not take ${unknown.join(', ')}. It takes: ${Object.keys(properties).join(', ') || 'nothing'}`
  const missing = required.filter((k) => args[k] == null)
  return missing.length ? `${missing.join(', ')} is required for ${name}` : null
}

// Pure dispatch. Exported for direct unit testing. The own-property +
// typeof-function guard prevents an inherited name like __proto__ or
// constructor (which arrives from untrusted MCP request params) from
// resolving to a non-tool and failing at call time.
export async function callTool (tools, name, args) {
  const handler = Object.prototype.hasOwnProperty.call(tools, name) ? tools[name] : undefined
  if (typeof handler !== 'function') {
    return { content: [{ type: 'text', text: `Unknown tool ${name}` }], isError: true }
  }
  const problem = argumentProblem(name, args || {})
  if (problem) return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { code: 'invalid_input', status: null, message: problem } }) }], isError: true }
  const result = await handler(args || {})
  return {
    content: [{ type: 'text', text: JSON.stringify(result) }],
    isError: result.ok === false
  }
}

async function main () {
  const token = process.env.VIMEO_ACCESS_TOKEN
  if (!token) {
    process.stderr.write(
      'VIMEO_ACCESS_TOKEN is not set. When run via the plugin, the launcher ' +
      '(scripts/run-mcp.mjs) resolves the token chain (config field, 1Password ' +
      'reference, or config file - see /vimeo:setup). Running index.js directly ' +
      'bypasses that chain, so export VIMEO_ACCESS_TOKEN yourself.\n'
    )
    process.exit(1)
  }
  const { server } = buildServer({ accessToken: token })
  await server.connect(new StdioServerTransport())
}

function isDirectRun () {
  try {
    if (!process.argv[1]) return false
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return false
  }
}

if (isDirectRun()) {
  main()
}
