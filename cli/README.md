# thunderbird-cli

> Low-level CLI to manage Mozilla Thunderbird email from the shell.

[![tests](https://github.com/reinhardullrich/thunderbird-cli/actions/workflows/test.yml/badge.svg)](https://github.com/reinhardullrich/thunderbird-cli/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Part of the [thunderbird-cli](https://github.com/reinhardullrich/thunderbird-cli) project.

## What it does

`tb` is a thin HTTP client that talks to a local Thunderbird WebExtension via a bridge daemon. The installed add-on controls which operations are allowed:

- **Search & read** — full-text search across accounts, batch reads, threads
- **Compose** — draft, open, or send (defaults to draft for safety)
- **Folders** — list, create, rename, info
- **Attachments** — list and download (base64 → file)
- **Bulk ops** — mark-read, move, tag, fetch with filters
- **Token-optimized** — `--fields`, `--compact`, `--max-body` for AI use

There is no delete command. Sending and mailbox changes are disabled by default.

## Installation

Follow [local setup](../docs/LOCAL-SETUP.md). Run the checkout's authenticated
`./tb` wrapper from the repository root, not an upstream npm package.

## Quick examples

```bash
./tb stats                                    # account/folder counts
./tb search "invoice" --since 7d              # find recent invoices
./tb read 123 --headers                       # cheap headers-only read
./tb compose --to "a@b.com" --body "Hi"       # save as draft
./tb attachment-download 123 1.2 --output invoice.pdf
```

Full reference: [docs/COMMANDS.md](https://github.com/reinhardullrich/thunderbird-cli/blob/main/docs/COMMANDS.md)

## Configuration

| Env var | Default |
|---|---|
| `TB_BRIDGE_HOST` | `127.0.0.1` |
| `TB_BRIDGE_PORT` | `7700` |
| `TB_AUTH_TOKEN` | (none) |

Config file: `~/.config/thunderbird-cli/config.json`

## License

MIT
