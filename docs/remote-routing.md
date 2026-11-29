# Remote target discovery

Call `host/targets` after the host handshake. The first response includes **This Mac** immediately. While `refreshing` is true, poll again for the completed snapshot. The host runs one bounded `tailscale status --json` probe in the background and reuses a completed snapshot for 15 seconds.

Tailscale owns login, node identity, routing and tailnet ACLs. Jabot reads the local daemon through the CLI using the current user's session. It never starts a login flow or reads auth keys. Set `optedInHosts` in Settings to the stable Tailscale node IDs the user wants to see. Before first use, show the selected hostname, MagicDNS name and IPs and require an explicit confirmation. Store that ID in `confirmedHosts`. Removing opt-in clears its confirmation.

This RPC inventories targets. Remote transport and dispatch are future work. A routing client must verify the target is online, opted in and confirmed before opening its authenticated transport. Re-resolve DNS/IP on reconnect and match the stable ID. A replaced node needs fresh approval. An offline peer is shown as offline. A missing CLI, expired login or failed probe yields local-only discovery. Keep pending remote work associated with its selected machine.
