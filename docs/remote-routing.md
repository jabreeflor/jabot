# Remote target discovery

Call `host/targets` after the host handshake. The first response includes **This Mac** immediately. While `refreshing` is true, poll again for the completed snapshot. The host runs one bounded `tailscale status --json` probe in the background and reuses a completed snapshot for 15 seconds.

Tailscale owns login, node identity, routing and tailnet ACLs. Jabot reads the local daemon through the CLI using the current user's session. It never starts a login flow or reads auth keys. Set `optedInHosts` in Settings to the stable Tailscale node IDs the user wants to see. Before first use, show the selected hostname, MagicDNS name and IPs and require an explicit confirmation. Store that ID in `confirmedHosts`. Removing opt-in clears its confirmation.

This RPC inventories targets. Remote transport and dispatch are future work. A routing client must verify the target is online, opted in and confirmed before opening its authenticated transport. Re-resolve DNS/IP on reconnect and match the stable ID. A replaced node needs fresh approval. An offline peer is shown as offline. A missing CLI, expired login or failed probe yields local-only discovery. Keep pending remote work associated with its selected machine.

## Params and answer

`host/targets` takes an optional `{ "all": true }`. Without it, the answer lists This Mac and opted-in peers only — what New Chat's host picker offers. With it, every peer on the tailnet is listed with `optedIn: false` where it applies; Settings › Devices & remote uses that list to opt machines in and out. A peer that is not opted in is never `confirmed`, even if a stale id is still stored.

The answer also carries `tailscale`: `checking` until the first probe finishes, `running` when the probe found a running tailnet, `unavailable` for a missing CLI, a stopped daemon or an expired login. Settings shows install-and-sign-in guidance for `unavailable`.

## In the app

- **Settings › Devices & remote** lists This Mac (always the default) and every discovered peer with an online dot, MagicDNS name and tailnet IP. A switch opts each into New Chat; a confirmed machine offers *Forget* to clear its confirmation.
- **New Chat's host chip** offers This Mac plus opted-in peers. Picking an unconfirmed peer shows an inline guard naming the hostname, MagicDNS name and IPs; *Confirm* stores the id in `confirmedHosts`. Because remote dispatch is not built yet, a remote selection disables Start and says so — nothing is quietly run on This Mac instead.
