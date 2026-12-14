# thunderbird-cli-bridge

> Stateless HTTP↔WebSocket bridge daemon between thunderbird-cli (or any HTTP client) and the Thunderbird WebExtension.

[![tests](https://github.com/reinhardullrich/thunderbird-cli/actions/workflows/test.yml/badge.svg)](https://github.com/reinhardullrich/thunderbird-cli/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Part of the [thunderbird-cli](https://github.com/reinhardullrich/thunderbird-cli) project.

## What it does

A small Node.js daemon (`tb-bridge`) that runs on your machine and forwards HTTP requests to the Thunderbird WebExtension over WebSocket. No business logic — pure proxy.

```
HTTP client (CLI / MCP / curl) ──HTTP→ tb-bridge ──WS→ Thunderbird Extension
                                       :7700           :7701
```

- **Stateless** — each request gets a UUID, response correlated, then forgotten
- **Localhost-only** — listens on `127.0.0.1` (no external exposure). Note that this bounds *remote* access only: any process running as the same OS user can reach the bridge. Set `TB_AUTH_TOKEN` to require a token — see [Authentication](#authentication)
- **Auto-reconnect on the extension side** — the extension retries after 3s, backing off to every 15s while the bridge is down, and immediately when the machine returns from idle

## Install and run

Follow [local setup](../docs/LOCAL-SETUP.md) to create the authenticated user
service and matching add-on. Do not start a second daemon alongside the service.
Check it from the checkout with `./tb bridge-status`.

## Authentication

The service, extension and client must share the same private token.
Requests with a missing, malformed, or incorrect token get `401` with a JSON error body. The
comparison is constant-time. `tb` and `tb-mcp` send the header automatically when `TB_AUTH_TOKEN`
is set in their environment or `bridge.authToken` in `~/.config/thunderbird-cli/config.json`.

Two behaviours are deliberate:

- **Unset `TB_AUTH_TOKEN` disables authentication** and the bridge says so at startup. This keeps
  the default zero-config setup working.
- **An empty `TB_AUTH_TOKEN` is refused at startup.** Failing open on an empty value would leave
  the bridge unauthenticated with nothing in the log to say so. Unset the variable to run without
  auth.

Give the token only to the callers that should have mailbox access — putting it somewhere every
local process can read it (a world-readable file, a shared shell profile) puts you back where you
started.

The WebSocket listener on `:7701` requires the same token in its handshake when
`TB_AUTH_TOKEN` is configured. Build the private add-on using
`--auth-file local-runtime/bridge.env`; see [local setup](../docs/LOCAL-SETUP.md).
Never publish the resulting token-containing XPI.

An existing extension connection cannot be replaced by a second connection.
Without token authentication, another local process can occupy the slot before
Thunderbird connects. Treat the host user, who can read private files, as trusted.

The bridge accepts only `--port` and `--ws-port` arguments. There is no
`--read-only` mode; unknown options fail at startup. HTTP request bodies are
limited to 40 MiB. Interrupted uploads do not stop the daemon, and UTF-8 bodies
are decoded after assembling their bytes. If a connection fails during a write,
the outcome may be unknown: inspect Thunderbird before retrying.

## Browser protections

Independently of the token, the bridge refuses traffic that can only come from a web page in
the user's browser, so a hostile site cannot send mail, delete messages, or impersonate the
extension:

- HTTP requests with an `Origin` header not listed in `TB_BRIDGE_CORS_ORIGINS` get `403`
  (default allowlist: the bridge's own `http://127.0.0.1:<port>` and `http://localhost:<port>`).
- HTTP requests whose `Host` is not an IP literal, `localhost`, `*.localhost` or `*.internal`
  (e.g. `host.docker.internal`) get `403` — this blocks DNS rebinding. Add other names with
  `TB_BRIDGE_ALLOWED_HOSTS=name1,name2`.
- WebSocket handshakes from `http:`, `https:`, `file:` or `null` origins are refused.

`tb`, `tb-mcp` and `curl` send no `Origin` header and are unaffected.

The bridge also pings the extension every 30 s (`TB_BRIDGE_WS_HEARTBEAT_MS`) and drops sockets
that stop answering, so requests fail fast after the machine sleeps instead of hanging.

## Endpoints

### `GET /bridge/status`

Returns bridge state without requiring the extension. Use this to check the daemon is up.
Subject to authentication when `TB_AUTH_TOKEN` is set.

```bash
./tb bridge-status
```

### Everything else

All other paths get forwarded to the Thunderbird extension via WebSocket and the response is returned as JSON. See [SPEC.md](https://github.com/reinhardullrich/thunderbird-cli/blob/main/SPEC.md) for protocol background.

## Prerequisites

Use Thunderbird 128+ with this checkout's add-on, the [CLI](../cli/README.md)
and optionally the [MCP server](../mcp/README.md).

## License

MIT
