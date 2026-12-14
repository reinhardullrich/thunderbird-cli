# Setup Guide

Use [authenticated local setup](LOCAL-SETUP.md) for this fork, including
upgrades. Follow [access control](ACCESS-CONTROL.md) to choose permissions.
The bridge, local CLI wrapper and installed add-on must agree on authentication.
Upstream packages, signed binaries and the unconfigured source manifest do
not replace your private build. MCP is optional.

## Verify from the configured checkout

```bash
./tb bridge-status
./tb health
./tb access
./tb search "test" --since 7d --limit 3
```

## Troubleshooting

- **Bridge unreachable:** check the generated user service and loopback HTTP
  port 7700. Do not start a second bridge.
- **Authentication failed:** check that the service and wrapper use the same
  private environment file used to build the add-on. Do not print the token.
- **Extension disconnected:** check that Thunderbird is running, the matching
  add-on is enabled and its WebSocket can connect to loopback port 7701.
  A temporary add-on loaded from source lacks the private token.
- **Request timed out:** search defaults to 120 seconds, other calls to 30.
  Narrow the date range or set an explicit CLI timeout in milliseconds.
  Thunderbird may still be processing the request. Check the outcome before
  retrying any write.
- **Folder counts:** use Thunderbird's Get Messages to refresh and open the
  folder if needed. The CLI cannot trigger a manual IMAP refresh.
