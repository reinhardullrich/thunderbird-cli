# thunderbird-cli MCP Server

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Optional local MCP server. The add-on enforces this fork's access policy.
Your MCP client receives whatever mail it requests.

Part of the [thunderbird-cli](https://github.com/reinhardullrich/thunderbird-cli) project.

## What it does

Exposes 12 email management tools to Claude Desktop:

| Tool | Description |
|---|---|
| `email_stats` | Account/folder overview, unread counts, totals |
| `email_search` | Cross-account search (15 filter options, relative dates) |
| `email_list` | List folder contents with sort/pagination |
| `email_read` | Both default and full include available text and HTML. Other modes: headers, raw, check-download. |
| `email_thread` | Get reference and subject matches |
| `email_compose` | Compose a draft by default. Optional `from` takes an identity ID from `tb identities`. |
| `email_reply` | Reply to message (default: draft) |
| `email_forward` | Forward to new recipient (default: draft) |
| `email_mark` | Pass a nonempty `messageIds` array and at least one boolean: `read`, `flagged` or `junk`. |
| `email_archive` | Archive or move messages, including move to Trash |
| `email_attachments` | List + download attachments (base64) |
| `email_folders` | List folders and get info; sync returns an explicit unsupported error |

**Safe defaults:** compose/reply/forward all default to **draft mode**. Sending requires the add-on's send permission and explicit user authorization. Message/folder deletion and emptying Trash are not implemented and cannot be enabled.

## Architecture

```
Claude Desktop ──stdio──> tb-mcp ──HTTP──> bridge daemon ──WS──> Thunderbird Extension
                                                                      ↓
                                                            All your email accounts
```

The MCP server is stateless. It calls the bridge daemon which forwards to the Thunderbird WebExtension. Your email accounts stay configured in Thunderbird where they always were.

## Prerequisites

You need three things running on your machine:

1. **Mozilla Thunderbird 128+** with your email accounts configured
2. **The thunderbird-cli bridge daemon** running on `127.0.0.1:7700`
3. **The thunderbird-cli WebExtension** loaded in Thunderbird

Follow [local setup](../docs/LOCAL-SETUP.md) to install the bridge and add-on.

## Installation

Use this checkout's server, not an upstream npm package. For an authenticated
bridge, provide the matching token through the process environment or private
client configuration. The MCP server does not source the CLI wrapper's environment
file. After [local setup](../docs/LOCAL-SETUP.md), replace the example path
below with the absolute path to the server in your checkout:

```json
{
  "mcpServers": {
    "thunderbird": {
      "command": "node",
      "args": ["/absolute/path/to/thunderbird-cli/mcp/src/server.js"]
    }
  }
}
```

## Claude Desktop Config Location

| OS | Path |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Linux | `~/.config/Claude/claude_desktop_config.json` |

After editing, restart Claude Desktop and check the tools list for `thunderbird`.

## Recommended: also install the companion skill

The companion skill covers draft review, handling untrusted mail, and limiting
output with `limit` on searches and `maxBody` on reads. Only the CLI supports
`--fields`.

One command on Claude Code:

```bash
cp -r skills/thunderbird-cli ~/.claude/skills/
```

On Claude.ai, zip and upload at **Settings → Capabilities → Skills**:

```bash
cd skills && zip -r thunderbird-cli.zip thunderbird-cli
# upload thunderbird-cli.zip
```

Full skill docs: [`skills/thunderbird-cli/SKILL.md`](https://github.com/reinhardullrich/thunderbird-cli/blob/main/skills/thunderbird-cli/SKILL.md).

## Configuration

The MCP server reads these environment variables (set in your Claude Desktop config under `env`):

| Variable | Default | Purpose |
|---|---|---|
| `TB_BRIDGE_HOST` | `127.0.0.1` | Bridge daemon host |
| `TB_BRIDGE_PORT` | `7700` | Bridge daemon HTTP port |
| `TB_AUTH_TOKEN` | (none) | Required for authenticated setup |

## Example prompts

Once configured, try these in Claude Desktop:

> "How many unread emails do I have across all accounts?"

> "Search for invoices from AWS in the last 30 days"

> "Show me the thread about the GMI Cloud SCALE program"

> "Reply to message ID 118 saying I'll be there Monday — save as draft so I can review"

> "List all attachments on message 245 and download the PDF"

> "Mark all messages from noreply@github.com in my inbox as read"

## Safety

- **Compose/reply/forward default to draft mode.** Claude cannot send emails without explicitly requesting `mode: "send"`.
- **No deletion or empty-Trash API exists.** Use the move operation to move messages to the correct account's Trash folder.
- **Search excludes junk/spam by default.** This reduces exposure but does not prevent prompt injection; all email content remains untrusted.
- **The bridge is local.** Bridge listens on `127.0.0.1` only.
- **No credentials are exposed.** Thunderbird handles all IMAP/SMTP — your passwords never leave its config.

See [SECURITY.md](https://github.com/reinhardullrich/thunderbird-cli/blob/main/SECURITY.md) for the full threat model and prompt-injection defenses.

## Troubleshooting

### "Bridge unreachable" / connection errors
- From the checkout, verify the bridge with `./tb bridge-status`.
- Is Thunderbird running with the extension loaded?
- Check Thunderbird's add-on debugging console for WebSocket errors

### Tools don't appear in Claude Desktop
- Did you restart Claude Desktop after editing the config?
- Check the Claude Desktop logs (View → Developer → Open Logs)
- Verify the JSON config is valid

### "Request timed out" on send
- SMTP send can take 30-60s on first connection
- Search defaults to 120s; other requests default to 30s. Check whether a send completed before any retry.

## Development

```bash
git clone https://github.com/reinhardullrich/thunderbird-cli
cd thunderbird-cli
npm ci --ignore-scripts
npm run test:mcp
```

## License

MIT — see [LICENSE](https://github.com/reinhardullrich/thunderbird-cli/blob/main/LICENSE)
