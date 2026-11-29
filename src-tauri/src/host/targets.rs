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
    pending: Option<Receiver<Vec<Peer>>>,
    refreshed: Option<Instant>,
    peers: Vec<Peer>,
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

fn parse_status(raw: &str) -> Vec<Peer> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Status {
        backend_state: String,
        peer: BTreeMap<String, Value>,
    }
    let Ok(status) = serde_json::from_str::<Status>(raw) else {
        return vec![];
    };
    if status.backend_state != "Running" {
        return vec![];
    }
    status
        .peer
        .into_values()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect()
}

impl Discovery {
    fn poll(&mut self) {
        if let Some(rx) = &self.pending {
            match rx.try_recv() {
                Err(TryRecvError::Empty) => return,
                result => {
                    self.peers = result.unwrap_or_default();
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
                .map(|s| parse_status(&s))
                .unwrap_or_default();
            let _ = tx.send(peers);
        });
    }
}

impl HostSession {
    pub(super) fn host_targets(&mut self) -> Result<Value, RpcError> {
        let settings = self.settings_get();
        let (opted, confirmed) = match settings {
            Ok(settings) => (settings.opted_in_hosts, settings.confirmed_hosts),
            Err(RpcError::StoreUnavailable) => (Vec::new(), Vec::new()),
            Err(err) => return Err(err),
        };
        self.discovery.poll();
        Ok(
            json!({"targets":visible_targets(&self.discovery.peers,&opted,&confirmed),"refreshing":self.discovery.pending.is_some()}),
        )
    }
}

fn visible_targets(peers: &[Peer], opted: &[String], confirmed: &[String]) -> Vec<Value> {
    let mut targets = vec![
        json!({"id":"local","label":"This Mac","local":true,"online":true,"optedIn":true,"confirmed":true,"ips":[]}),
    ];
    for peer in peers {
        if opted.contains(&peer.id) {
            targets.push(json!({"id":peer.id,"label":peer.host_name,"local":false,"online":peer.online,"dns":peer.dns_name.trim_end_matches('.'),"ips":peer.ips,"optedIn":true,"confirmed":confirmed.contains(&peer.id)}));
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
        let peers = parse_status(&status.to_string());
        assert_eq!(peers.len(), 1);
        assert_eq!(peers[0].id, "stable");
        assert!(!peers[0].online);
        assert_eq!(visible_targets(&peers, &[], &[]).len(), 1);
        let opted = ["stable".to_string()];
        let visible = visible_targets(&peers, &opted, &[]);
        assert_eq!(visible[1]["dns"], "studio.test");
        assert_eq!(visible[1]["confirmed"], false);
        assert_eq!(
            visible_targets(&peers, &opted, &opted)[1]["confirmed"],
            true
        );
        assert!(parse_status(&status.to_string().replace("Running", "Stopped")).is_empty());
        assert!(parse_status("invalid").is_empty());
    }
}
