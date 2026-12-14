# thunderbird-cli

> Read and search Thunderbird email through a CLI, with optional MCP and configurable action permissions.

## This fork

This fork adds [configurable access rights](docs/ACCESS-CONTROL.md), plus the
correctness and transport fixes listed in [Unreleased changes](CHANGELOG.md).
Reading/searching are always available. Attachment downloads and unsent draft
preparation default to enabled; sending and changes to existing mail default to
disabled. Copy `access.example.json`, customize it, and build your own add-on.
Run `tb access` to check what the installed add-on permits. MCP is optional.
Deletion and emptying Trash are not implemented and cannot be enabled. Use
the move command with a Trash folder ID to move mail to Trash.
This is a fork of [Vitalii Ionov's project](https://github.com/vitalio-sh/thunderbird-cli).
Upstream npm packages and signed add-ons do not include this fork's changes.
Version tags run the tests and a build check, not a public release.

For one authenticated CLI-only installation, use [local setup](docs/LOCAL-SETUP.md).
It includes the bridge service, private XPI builder, attachments on new drafts and
replies, native quotation preservation, sender/recipient selection and draft inspection.

[![tests](https://github.com/reinhardullrich/thunderbird-cli/actions/workflows/test.yml/badge.svg)](https://github.com/reinhardullrich/thunderbird-cli/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)
[![Thunderbird](https://img.shields.io/badge/thunderbird-128%2B-blue)](https://www.thunderbird.net)
[![MCP](https://img.shields.io/badge/MCP-compatible-purple)](https://modelcontextprotocol.io)

<p align="center">
  <img src="assets/demo.gif" alt="thunderbird-cli demo — Claude answering an email-overview question via MCP" width="700">
</p>

## Why

Thunderbird manages accounts and IMAP/SMTP credentials. The CLI and optional
MCP server communicate with a local bridge. Content returned to an AI client
is subject to that client's data handling.

## Quick Start

Use [authenticated local setup](docs/LOCAL-SETUP.md) to prepare the checkout,
configure the service and install a matching private add-on. Never share that
XPI. From the configured checkout, verify the connection and permissions:

```bash
./tb bridge-status
./tb health
./tb access
```

## Usage

```bash
# How many unread across all accounts?
./tb stats

# Find invoices from AWS in the last 30 days
./tb search "invoice" --from aws --since 30d --fields id,author,subject,date

# Read a message (token-efficient — cap each body at 500 characters)
./tb read 89900 --max-body 500

# Reply as draft (never auto-sends)
./tb reply 89900 --body "Thanks, I'll review tomorrow"

# Download a PDF attachment
./tb attachment-download 11 1.2 --output invoice.pdf

# Move old newsletters (requires the move permission)
./tb bulk move "account1://INBOX" "account1://Archive" \
  --from "newsletter@" --older-than 30
```

Full command reference: **[docs/COMMANDS.md](docs/COMMANDS.md)**

## Use with Claude Desktop

Use the [local MCP configuration](mcp/README.md#installation) for this checkout.
After restarting the client, try:

> *"How many unread emails do I have?"*
> *"Find invoices from AWS last month"*
> *"Reply to message 118 saying I'll attend — save as draft"*
> *"Download the PDF attachment from message 245"*

Full MCP guide: **[mcp/README.md](mcp/README.md)**

## How It Works

<p align="center">
  <img src="assets/architecture.png" alt="thunderbird-cli architecture — clients → npm entrypoints → bridge daemon → Thunderbird" width="900">
</p>

| Component | Role |
|---|---|
| **Extension** (`extension/`) | Thunderbird WebExtension. Calls `messenger.*` APIs. |
| **Bridge** (`bridge/`) | Stateless HTTP↔WebSocket proxy daemon. No business logic. |
| **CLI** (`cli/`) | `./tb` command. Thin HTTP client. JSON output. |
| **MCP** (`mcp/`) | `tb-mcp` server — 12 curated tools for Claude Desktop. |

Thunderbird is the source of truth. The CLI never caches or stores email data.

## How this compares

| Tool | Credentials | AI-agent ready | Compose / send | Multi-account | Runtime |
|---|---|---|---|---|---|
| **thunderbird-cli** | stay in Thunderbird | ✅ CLI + MCP, JSON out | ✅ draft / open / send | ✅ any Thunderbird account | Node.js |
| Raw IMAP libs (imapflow, imaplib) | you manage them | you wire it yourself | SMTP, separate | manual per account | varies |
| [notmuch](https://notmuchmail.org) | via your MUA | CLI only, text output | ❌ reader only | via config | C |
| [mu / mu4e](https://www.djcbsoftware.nl/code/mu/) | via your MUA | CLI only, sexp/text | ❌ reader only | via config | C |
| [himalaya](https://github.com/soywod/himalaya) | in config files | ✅ CLI, JSON out | ✅ | ✅ | Rust |
| [mutt / neomutt](http://www.mutt.org) | in muttrc | ❌ interactive TUI | ✅ | via config | C |

The niche: **you already trust Thunderbird with your credentials and account state.** This tool surfaces that as a machine-readable API without asking you to re-configure IMAP/SMTP anywhere else.

## Documentation

| Doc | What's inside |
|---|---|
| [docs/SETUP.md](docs/SETUP.md) | Setup and troubleshooting |
| [docs/COMMANDS.md](docs/COMMANDS.md) | CLI command reference |
| [docs/CLAUDE.md](docs/CLAUDE.md) | AI-agent-focused quick reference + security rules |
| [skills/thunderbird-cli/SKILL.md](skills/thunderbird-cli/SKILL.md) | **Companion Claude Skill** — recipes, safety defaults, token patterns |
| [mcp/README.md](mcp/README.md) | Claude Desktop integration guide |
| [AGENTS.md](AGENTS.md) | Guide for AI agents editing this codebase |
| [SPEC.md](SPEC.md) | Full technical specification |
| [SECURITY.md](SECURITY.md) | Threat model, prompt-injection defenses |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Dev setup, code style, PR process |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## Contributing

Contributions welcome. Please open an issue first to discuss non-trivial changes. See [CONTRIBUTING.md](CONTRIBUTING.md) for local dev setup and tests.

## License

MIT — see [LICENSE](LICENSE)
