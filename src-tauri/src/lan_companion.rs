use serde::Serialize;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::State;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanCompanionInfo {
    pub running: bool,
    pub url: String,
    pub port: u16,
    pub lan_ip: String,
}

struct RunningServer {
    stop_flag: Arc<AtomicBool>,
    snapshot: Arc<Mutex<String>>,
    info: LanCompanionInfo,
}

#[derive(Default)]
pub struct LanCompanionState {
    inner: Mutex<Option<RunningServer>>,
}

fn detect_lan_ipv4() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        // Non-sending connect lets the OS pick the active LAN interface IPv4 address.
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(local) = sock.local_addr() {
                if local.ip().is_ipv4() && !local.ip().is_loopback() {
                    return local.ip().to_string();
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

const COMPANION_HTML: &str = r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Riverline Live Night Companion</title>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #101b16; color: #f2efe9; padding: 20px; }
    .wrap { max-width: 680px; margin: 0 auto; }
    .brand { color: #caa86c; font-weight: 700; letter-spacing: .08em; font-size: 13px; text-transform: uppercase; }
    h1 { margin: 6px 0 4px; font-size: 26px; }
    .sub { color: #a8b5ae; font-size: 14px; margin: 0 0 18px; }
    .card { background: #172720; border: 1px solid #2b4238; border-radius: 14px; padding: 16px; margin-bottom: 14px; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #24382f; font-size: 14px; }
    th { color: #a8b5ae; font-size: 12px; text-transform: uppercase; }
    .pos { color: #56c28c; font-weight: 600; }
    .neg { color: #e06c6c; font-weight: 600; }
    .foot { color: #7e9087; font-size: 12px; text-align: center; margin-top: 18px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="brand">♠ Riverline · Local Read-Only Companion</div>
    <h1 id="title">Game Night</h1>
    <p class="sub" id="meta">Connecting to host...</p>
    <div class="card">
      <table>
        <thead><tr><th>Player</th><th>Buy-in</th><th>Cash-out</th><th>Net</th></tr></thead>
        <tbody id="rows"><tr><td colspan="4">Waiting for ledger...</td></tr></tbody>
      </table>
    </div>
    <p class="foot">Read-only local Wi-Fi view · Auto-refreshes every 5s · Zero cloud</p>
  </div>
  <script>
    async function refresh() {
      try {
        const res = await fetch('/api/state', { cache: 'no-store' });
        const d = await res.json();
        document.getElementById('title').textContent = d.title || 'Game Night';
        document.getElementById('meta').textContent =
          (d.stakes || '') + (d.status ? ' · ' + d.status : '') + (d.unit ? ' · Unit: ' + d.unit : '');
        const rows = Array.isArray(d.players) ? d.players : [];
        document.getElementById('rows').innerHTML = rows.length
          ? rows.map(p => {
              const cls = p.net > 0 ? 'pos' : p.net < 0 ? 'neg' : '';
              const netStr = (p.net > 0 ? '+' : '') + p.net;
              return '<tr><td>' + p.name + '</td><td>' + p.buyIn + '</td><td>' + p.cashOut + '</td><td class="' + cls + '">' + netStr + '</td></tr>';
            }).join('')
          : '<tr><td colspan="4">No players seated yet.</td></tr>';
      } catch (e) {
        document.getElementById('meta').textContent = 'Host offline or paused.';
      }
    }
    refresh();
    setInterval(refresh, 5000);
  </script>
</body>
</html>"#;

fn handle_client(mut stream: TcpStream, snapshot: &Arc<Mutex<String>>) {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let mut buf = [0u8; 2048];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");
    let path = first_line.split_whitespace().nth(1).unwrap_or("/");

    if path.starts_with("/api/state") {
        let body = snapshot
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "{}".to_string());
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let _ = stream.write_all(resp.as_bytes());
    } else {
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            COMPANION_HTML.len(),
            COMPANION_HTML
        );
        let _ = stream.write_all(resp.as_bytes());
    }
    let _ = stream.flush();
}

pub fn start_server_inner(
    state: &LanCompanionState,
    snapshot_json: String,
) -> Result<LanCompanionInfo, String> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "LAN companion lock poisoned".to_string())?;

    if let Some(existing) = guard.as_ref() {
        if let Ok(mut snap) = existing.snapshot.lock() {
            *snap = snapshot_json;
        }
        return Ok(existing.info.clone());
    }

    let listener = TcpListener::bind("0.0.0.0:0")
        .map_err(|e| format!("Could not bind local LAN port: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Could not configure non-blocking listener: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Could not read bound port: {e}"))?
        .port();

    let lan_ip = detect_lan_ipv4();
    let url = format!("http://{lan_ip}:{port}");
    let info = LanCompanionInfo {
        running: true,
        url,
        port,
        lan_ip,
    };

    let stop_flag = Arc::new(AtomicBool::new(false));
    let snapshot = Arc::new(Mutex::new(snapshot_json));
    let stop_clone = Arc::clone(&stop_flag);
    let snap_clone = Arc::clone(&snapshot);

    thread::spawn(move || {
        while !stop_clone.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((stream, _)) => handle_client(stream, &snap_clone),
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(40));
                }
                Err(_) => break,
            }
        }
    });

    *guard = Some(RunningServer {
        stop_flag,
        snapshot,
        info: info.clone(),
    });
    Ok(info)
}

#[tauri::command]
pub fn start_lan_companion(
    state: State<'_, LanCompanionState>,
    snapshot_json: String,
) -> Result<LanCompanionInfo, String> {
    start_server_inner(&state, snapshot_json)
}

#[tauri::command]
pub fn update_lan_companion(
    state: State<'_, LanCompanionState>,
    snapshot_json: String,
) -> Result<bool, String> {
    let guard = state
        .inner
        .lock()
        .map_err(|_| "LAN companion lock poisoned".to_string())?;
    if let Some(existing) = guard.as_ref() {
        if let Ok(mut snap) = existing.snapshot.lock() {
            *snap = snapshot_json;
            return Ok(true);
        }
    }
    Ok(false)
}

#[tauri::command]
pub fn stop_lan_companion(state: State<'_, LanCompanionState>) -> Result<bool, String> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "LAN companion lock poisoned".to_string())?;
    if let Some(existing) = guard.take() {
        existing.stop_flag.store(true, Ordering::Relaxed);
        return Ok(true);
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lan_companion_serves_html_and_json_state() {
        let state = LanCompanionState::default();
        let info = start_server_inner(&state, r#"{"title":"Friday Night","players":[]}"#.to_string())
            .expect("server should start");
        assert!(info.running);
        assert!(info.port > 0);

        let mut stream =
            TcpStream::connect(format!("127.0.0.1:{}", info.port)).expect("connect to local port");
        stream
            .write_all(b"GET /api/state HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).unwrap();
        assert!(resp.contains("200 OK"));
        assert!(resp.contains("Friday Night"));

        let srv = state.inner.lock().unwrap().take();
        if let Some(srv) = srv {
            srv.stop_flag.store(true, Ordering::Relaxed);
        }
    }
}
