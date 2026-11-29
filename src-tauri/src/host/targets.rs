//! Local Tailscale status snapshot. Discovery never dials a peer.
use super::harness::doctor::{ProbeHost, SystemProbe};
use super::protocol::error::RpcError;
use super::HostSession;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::{Duration, Instant};

#[derive(Default, Debug)]
pub(super) struct Discovery {
    pending: Option<Receiver<Option<Vec<Peer>>>>,
    refreshed: Option<Instant>,
    peers: Vec<Peer>,
    /// Whether the last completed probe found a running tailnet. `None` until
    /// one has finished, so Settings can say "checking" rather than "missing".
    running: Option<bool>,
}

/// `host/targets` params. `all` lists every peer on the tailnet, opted in or
/// not, for the Settings pane where a person chooses which ones to opt in.
/// New Chat never sets it: its picker only ever shows opted-in machines.
#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TargetsParams {
    pub all: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Peer {
    #[serde(rename = "ID")]
    id: String,
    host_name: String,
    #[serde(rename = "DNSName", default)]
    dns_name: String,
    #[serde(rename = "TailscaleIPs", default)]
    ips: Vec<std::net::IpAddr>,
    online: bool,
}

/// `None` when the CLI answered but the tailnet is not running (or the
/// answer is unreadable) — the same "local only" outcome as a missing CLI.
fn parse_status(raw: &str) -> Option<Vec<Peer>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Status {
        backend_state: String,
        peer: BTreeMap<String, Value>,
    }
    let status = serde_json::from_str::<Status>(raw).ok()?;
    if status.backend_state != "Running" {
        return None;
    }
    Some(
        status
            .peer
            .into_values()
            .filter_map(|v| serde_json::from_value(v).ok())
            .collect(),
    )
}

impl Discovery {
    fn poll(&mut self) {
        if let Some(rx) = &self.pending {
            match rx.try_recv() {
                Err(TryRecvError::Empty) => return,
                result => {
                    let peers = result.ok().flatten();
                    self.running = Some(peers.is_some());
                    self.peers = peers.unwrap_or_default();
                    self.pending = None;
                    self.refreshed = Some(Instant::now());
                }
            }
        }
        if self
            .refreshed
            .is_some_and(|t| t.elapsed() < Duration::from_secs(15))
        {
            return;
        }
        let (tx, rx) = mpsc::channel();
        self.pending = Some(rx);
        std::thread::spawn(move || {
            let peers = SystemProbe
                .output("tailscale", &["status".into(), "--json".into()])
                .ok()
                .and_then(|s| parse_status(&s));
            let _ = tx.send(peers);
        });
    }
}

impl HostSession {
    pub(super) fn host_targets(&mut self, params: TargetsParams) -> Result<Value, RpcError> {
        let settings = self.settings_get();
        let (opted, confirmed) = match settings {
            Ok(settings) => (settings.opted_in_hosts, settings.confirmed_hosts),
            Err(RpcError::StoreUnavailable) => (Vec::new(), Vec::new()),
            Err(err) => return Err(err),
        };
        self.discovery.poll();
        Ok(
            json!({"targets":visible_targets(&self.discovery.peers,&opted,&confirmed,params.all),"refreshing":self.discovery.pending.is_some(),"tailscale":match self.discovery.running { None => "checking", Some(true) => "running", Some(false) => "unavailable" }}),
        )
    }
}

fn visible_targets(
    peers: &[Peer],
    opted: &[String],
    confirmed: &[String],
    all: bool,
) -> Vec<Value> {
    let mut targets = vec![
        json!({"id":"local","label":"This Mac","local":true,"online":true,"optedIn":true,"confirmed":true,"ips":[]}),
    ];
    for peer in peers {
        let opted_in = opted.contains(&peer.id);
        if opted_in || all {
            targets.push(json!({"id":peer.id,"label":peer.host_name,"local":false,"online":peer.online,"dns":peer.dns_name.trim_end_matches('.'),"ips":peer.ips,"optedIn":opted_in,"confirmed":opted_in && confirmed.contains(&peer.id)}));
        }
    }
    targets
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_stable_ids_and_offline_peers_only_from_running_tailnet() {
        let status = json!({"BackendState":"Running","Peer":{"nodekey:x":{"ID":"stable","HostName":"studio","DNSName":"studio.test.","TailscaleIPs":["100.64.0.1"],"Online":false},"bad":{}}});
        let peers = parse_status(&status.to_string()).expect("running tailnet");
        assert_eq!(peers.len(), 1);
        assert_eq!(peers[0].id, "stable");
        assert!(!peers[0].online);
        assert_eq!(visible_targets(&peers, &[], &[], false).len(), 1);
        let opted = ["stable".to_string()];
        let visible = visible_targets(&peers, &opted, &[], false);
        assert_eq!(visible[1]["dns"], "studio.test");
        assert_eq!(visible[1]["confirmed"], false);
        assert_eq!(
            visible_targets(&peers, &opted, &opted, false)[1]["confirmed"],
            true
        );
        assert!(parse_status(&status.to_string().replace("Running", "Stopped")).is_none());
        assert!(parse_status("invalid").is_none());
    }

    #[test]
    fn all_lists_peers_that_are_not_opted_in_without_confirming_them() {
        let status = json!({"BackendState":"Running","Peer":{"a":{"ID":"stable","HostName":"studio","DNSName":"studio.test.","TailscaleIPs":["100.64.0.1"],"Online":true}}});
        let peers = parse_status(&status.to_string()).expect("running tailnet");
        // A stale confirmation for a host that is no longer opted in must not
        // read as confirmed: opt-in is the gate, confirmation sits behind it.
        let stale = ["stable".to_string()];
        let visible = visible_targets(&peers, &[], &stale, true);
        assert_eq!(visible.len(), 2);
        assert_eq!(visible[1]["optedIn"], false);
        assert_eq!(visible[1]["confirmed"], false);
        assert_eq!(visible[1]["online"], true);
    }
}
