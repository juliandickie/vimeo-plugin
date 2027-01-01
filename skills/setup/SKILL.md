---
name: setup
description: First-run setup for the Vimeo plugin - verify the access token and scopes and create or locate the manifest Google Sheet.
disable-model-invocation: true
argument-hint: ""
---

# Vimeo - Setup

Run this once per machine before any sync.

## Steps

1. Confirm the token. Call vimeo_whoami. If it returns ok with an account,
the token authenticates. Be honest about the limit of this check - a
non-mutating call confirms the token works but does not enumerate granted
scopes, so it cannot prove the write scopes are present. Tell the user the
token must have all of these scopes - public, private, edit, upload,
video_files - and ask them to confirm that in their Vimeo app settings.
The delete scope is optional. Without it captions still update, but each
update leaves the old track on the video, hidden.
State plainly that if a write scope (edit, upload, video_files) is missing
it will surface as an auth_scope error on the first sync, not now. A
missing write scope surfaces as an auth_scope error at the first write,
not at preflight. If the folder-move step specifically returns auth_scope
while the five scopes are granted, add the interact scope to the token and
retry - Vimeo's bundled 2023 spec file marks the folder-move endpoint with
interact even though the live reference says edit, and the live reference
is the authority this plugin follows. If vimeo_whoami itself returns an
auth_scope error, the token is missing or invalid - tell the user to
generate a personal access token at the Vimeo developer apps page with
those five scopes.

The token can be supplied three ways; the server tries them in this order
and stops at the first configured one. A configured method that fails is a
loud error, never a silent fallthrough.

Method 1 - Direct token - paste the personal access token into the Vimeo
Access Token config field (stored in the OS keychain). Simplest for a
solo setup.

Method 2 - 1Password (recommended for teams) - store the token in a
shared vault, then put its secret reference
(op://VaultName/ItemName/FieldName) in the 1Password Secret Reference
config field. Needs the op CLI (brew install 1password-cli) signed in to
the account. The token never lands on disk and rotates centrally in the
vault. op must be signed in and 1Password unlocked before the session
starts - the read happens at server start, can prompt for biometric
approval, and gives up after 25 seconds, so an unanswered prompt fails
the launch rather than hanging it.

Method 3 - Config file - create ~/.config/vimeo-plugin/config.toml (or
under XDG_CONFIG_HOME) containing either access_token = "..." or op_ref =
"op://..." and chmod 600 it. For machines where neither config field nor
1Password is available. Unquoted values cannot contain # or quote
characters - quote the value if in doubt. When a file has both
access_token and op_ref, access_token wins.

Whichever method is used, the token is resolved once, when the MCP
server starts - any token change, including rotating or replacing an
existing one, needs the session restarted before it takes effect.

If the server reports no token found, it lists exactly which of the three
it tried - fix the one you intended and restart the session.

If the vimeo tools are simply ABSENT from a session, the likeliest cause
is that no token method is configured at all - the server exits before
registering its tools. The tried-list explanation lands in the MCP debug
log (run claude --debug=mcp to see it, or check /mcp for the failed server
row). Configure any of the three methods above and start a new session.

If op read fails with "multiple accounts found", the op CLI is signed in
to more than one 1Password account. Set the 1Password Account config field
to the account's sign-in address (op account list shows them, for example
yourteam.1password.com) - the plugin then passes it to op with --account.
Setting OP_ACCOUNT in the environment works too, but the config field is
the reliable path since GUI-launched sessions do not inherit shell
variables.

2. Resolve the manifest Sheet. If the plugin config field Manifest Google
Sheet ID is set, use it as the manifest and confirm it is readable using the
Scribe plugin's Sheets tools. If that Sheet is not readable (wrong id, no
permission, deleted), do not create a second sheet silently - tell the user
the configured Sheet is not accessible and ask them to verify the id or clear
the config field so a fresh sheet is created. If the config field is empty,
create a new spreadsheet using the Scribe plugin's Sheets tools titled "Vimeo
Sync Manifest" with a single header row exactly - row_id, asset_type,
drive_file_id, drive_file_name, drive_folder_id, vimeo_video_id,
vimeo_folder_id, language, content_hash, status, last_synced_at,
prior_version_ref, notes. Then show the new Sheet ID and instruct the user to
paste it into the Manifest Google Sheet ID config field so future sessions
reuse it.

3. Report the final state - token authenticates yes or no, the required
scopes the user still needs to self-confirm, manifest Sheet ID, and whether it
is freshly created or reused.

Never write any Vimeo data during setup. This is read and bootstrap only.
