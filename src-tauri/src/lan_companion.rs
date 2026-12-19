use serde::Serialize;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::State;

pub const MAX_SNAPSHOT_BYTES: usize = 262_144;
const MAX_CONCURRENT_CLIENTS: usize = 16;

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
    accept_handle: Option<thread::JoinHandle<()>>,
}

impl Drop for RunningServer {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        let addr = std::net::SocketAddr::from(([127, 0, 0, 1], self.info.port));
        let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(50));
        if let Some(handle) = self.accept_handle.take() {
            let _ = handle.join();
        }
    }
}

struct ActiveClientGuard {
    counter: Arc<AtomicUsize>,
}

impl Drop for ActiveClientGuard {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::AcqRel);
    }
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
        const tbody = document.getElementById('rows');
        tbody.textContent = '';
        if (!rows.length) {
          const tr = document.createElement('tr');
          const td = document.createElement('td');
          td.colSpan = 4;
          td.textContent = 'No players seated yet.';
          tr.appendChild(td);
          tbody.appendChild(tr);
        } else {
          for (const p of rows) {
            const tr = document.createElement('tr');
            const buyIn = Number(p && p.buyIn);
            const cashOut = Number(p && p.cashOut);
            const net = Number(p && p.net);
            const buyInStr = Number.isFinite(buyIn) ? String(buyIn) : '0';
            const cashOutStr = Number.isFinite(cashOut) ? String(cashOut) : '0';
            const netVal = Number.isFinite(net) ? net : 0;
            const netStr = (netVal > 0 ? '+' : '') + netVal;

            const tdName = document.createElement('td');
            tdName.textContent = p && p.name != null ? String(p.name) : '';
            const tdBuy = document.createElement('td');
            tdBuy.textContent = buyInStr;
            const tdCash = document.createElement('td');
            tdCash.textContent = cashOutStr;
            const tdNet = document.createElement('td');
            if (netVal > 0) tdNet.className = 'pos';
            else if (netVal < 0) tdNet.className = 'neg';
            tdNet.textContent = netStr;

            tr.appendChild(tdName);
            tr.appendChild(tdBuy);
            tr.appendChild(tdCash);
            tr.appendChild(tdNet);
            tbody.appendChild(tr);
          }
        }
      } catch (e) {
        document.getElementById('meta').textContent = 'Host offline or paused.';
      }
    }
    refresh();
    setInterval(refresh, 5000);
  </script>
</body>
</html>"#;

fn validate_snapshot_json(snapshot_json: &str) -> Result<(), String> {
    if snapshot_json.len() > MAX_SNAPSHOT_BYTES {
        return Err(format!(
            "Snapshot JSON exceeds maximum size of {} bytes (got {})",
            MAX_SNAPSHOT_BYTES,
            snapshot_json.len()
        ));
    }
    let parsed: serde_json::Value = serde_json::from_str(snapshot_json)
        .map_err(|e| format!("Invalid snapshot JSON: {e}"))?;
    if !parsed.is_object() {
        return Err("Snapshot JSON must be a JSON object".to_string());
    }
    Ok(())
}

fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    extra_headers: &str,
    content_type: &str,
    body: &str,
    send_body: bool,
) {
    let header = format!(
        "HTTP/1.1 {status}\r\n\
        Content-Type: {content_type}\r\n\
        Cache-Control: no-store\r\n\
        Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'\r\n\
        X-Content-Type-Options: nosniff\r\n\
        X-Frame-Options: DENY\r\n\
        Referrer-Policy: no-referrer\r\n\
        {extra_headers}\
        Content-Length: {}\r\n\
        Connection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    if send_body && !body.is_empty() {
        let _ = stream.write_all(body.as_bytes());
    }
    let _ = stream.flush();
}

fn handle_client(mut stream: TcpStream, snapshot: &Arc<Mutex<String>>) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));

    let mut buf = [0u8; 4096];
    let mut total = 0usize;
    while total < buf.len() {
        match stream.read(&mut buf[total..]) {
            Ok(0) => break,
            Ok(n) => {
                total += n;
                if buf[..total].windows(4).any(|w| w == b"\r\n\r\n")
                    || buf[..total].windows(2).any(|w| w == b"\n\n")
                {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    if total == 0 {
        return;
    }

    let req = String::from_utf8_lossy(&buf[..total]);
    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("/");

    if method != "GET" && method != "HEAD" {
        write_http_response(
            &mut stream,
            "405 Method Not Allowed",
            "Allow: GET, HEAD\r\n",
            "text/plain; charset=utf-8",
            "Method Not Allowed",
            true,
        );
        return;
    }

    let send_body = method == "GET";
    if path == "/api/state" || path.starts_with("/api/state?") {
        let body = snapshot
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "{}".to_string());
        write_http_response(
            &mut stream,
            "200 OK",
            "",
            "application/json; charset=utf-8",
            &body,
            send_body,
        );
    } else {
        write_http_response(
            &mut stream,
            "200 OK",
            "",
            "text/html; charset=utf-8",
            COMPANION_HTML,
            send_body,
        );
    }
}

pub fn start_server_inner(
    state: &LanCompanionState,
    snapshot_json: String,
) -> Result<LanCompanionInfo, String> {
    validate_snapshot_json(&snapshot_json)?;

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
    let active_clients = Arc::new(AtomicUsize::new(0));
    let stop_clone = Arc::clone(&stop_flag);
    let snap_clone = Arc::clone(&snapshot);
    let active_clone = Arc::clone(&active_clients);

    let accept_handle = thread::spawn(move || {
        while !stop_clone.load(Ordering::Acquire) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    if stop_clone.load(Ordering::Acquire) {
                        break;
                    }
                    let acquired = loop {
                        let cur = active_clone.load(Ordering::Acquire);
                        if cur >= MAX_CONCURRENT_CLIENTS {
                            break false;
                        }
                        if active_clone
                            .compare_exchange_weak(cur, cur + 1, Ordering::AcqRel, Ordering::Acquire)
                            .is_ok()
                        {
                            break true;
                        }
                    };
                    if acquired {
                        let snap_worker = Arc::clone(&snap_clone);
                        let active_worker = Arc::clone(&active_clone);
                        if thread::Builder::new()
                            .name("lan-companion-client".to_string())
                            .spawn(move || {
                                let _guard = ActiveClientGuard {
                                    counter: active_worker,
                                };
                                handle_client(stream, &snap_worker);
                            })
                            .is_err()
                        {
                            active_clone.fetch_sub(1, Ordering::AcqRel);
                        }
                    } else {
                        let _ = stream.set_nonblocking(true);
                        let _ = stream.write_all(
                            b"HTTP/1.1 503 Service Unavailable\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\nContent-Length: 19\r\nConnection: close\r\n\r\nService Unavailable",
                        );
                    }
                }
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
        accept_handle: Some(accept_handle),
    });
    Ok(info)
}

pub fn update_server_inner(
    state: &LanCompanionState,
    snapshot_json: String,
) -> Result<bool, String> {
    validate_snapshot_json(&snapshot_json)?;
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

pub fn stop_server_inner(state: &LanCompanionState) -> Result<bool, String> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "LAN companion lock poisoned".to_string())?;
    if let Some(existing) = guard.take() {
        drop(existing);
        return Ok(true);
    }
    Ok(false)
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
    update_server_inner(&state, snapshot_json)
}

#[tauri::command]
pub fn stop_lan_companion(state: State<'_, LanCompanionState>) -> Result<bool, String> {
    stop_server_inner(&state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn send_raw_request(port: u16, req: &[u8]) -> String {
        let mut stream =
            TcpStream::connect(format!("127.0.0.1:{port}")).expect("connect to local port");
        stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        stream.write_all(req).unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).unwrap();
        resp
    }

    #[test]
    fn lan_companion_serves_html_and_json_state_with_security_headers() {
        let state = LanCompanionState::default();
        let info = start_server_inner(&state, r#"{"title":"Friday Night","players":[]}"#.to_string())
            .expect("server should start");
        assert!(info.running);
        assert!(info.port > 0);

        let json_resp = send_raw_request(
            info.port,
            b"GET /api/state HTTP/1.1\r\nHost: localhost\r\n\r\n",
        );
        assert!(json_resp.contains("200 OK"));
        assert!(json_resp.contains("Friday Night"));
        assert!(json_resp.contains("Content-Security-Policy: default-src 'none'"));
        assert!(json_resp.contains("X-Content-Type-Options: nosniff"));
        assert!(json_resp.contains("X-Frame-Options: DENY"));
        assert!(json_resp.contains("Referrer-Policy: no-referrer"));

        let html_resp = send_raw_request(info.port, b"GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
        assert!(html_resp.contains("200 OK"));
        assert!(html_resp.contains("Content-Security-Policy: default-src 'none'"));
        assert!(html_resp.contains("X-Content-Type-Options: nosniff"));
        assert!(html_resp.contains("X-Frame-Options: DENY"));
        assert!(html_resp.contains("document.createElement('tr')"));
        assert!(!html_resp.contains(".innerHTML"));

        assert!(stop_server_inner(&state).unwrap());
    }

    #[test]
    fn companion_html_has_no_inner_html_and_safely_handles_xss_payload_via_text_content() {
        assert!(!COMPANION_HTML.contains(".innerHTML"));
        assert!(COMPANION_HTML.contains("tdName.textContent"));

        let state = LanCompanionState::default();
        let payload = r#"{"title":"Night","players":[{"name":"<img src=x onerror=alert(1)>","buyIn":100,"cashOut":120,"net":20}]}"#.to_string();
        let info = start_server_inner(&state, payload).expect("server starts");

        let html_resp = send_raw_request(info.port, b"GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
        assert!(!html_resp.contains("<img src=x onerror=alert(1)>"));
        assert!(!html_resp.contains(".innerHTML"));

        let json_resp = send_raw_request(
            info.port,
            b"GET /api/state HTTP/1.1\r\nHost: localhost\r\n\r\n",
        );
        assert!(json_resp.contains("application/json"));
        assert!(json_resp.contains("X-Content-Type-Options: nosniff"));
    }

    #[test]
    fn rejects_oversized_and_invalid_json_snapshots() {
        let state = LanCompanionState::default();
        assert!(start_server_inner(&state, "not-json".to_string()).is_err());
        assert!(start_server_inner(&state, "[1, 2, 3]".to_string()).is_err());
        assert!(start_server_inner(&state, "\"string\"".to_string()).is_err());

        let big = format!("{{\"data\":\"{}\"}}", "x".repeat(MAX_SNAPSHOT_BYTES));
        assert!(big.len() > MAX_SNAPSHOT_BYTES);
        assert!(start_server_inner(&state, big.clone()).is_err());

        let _info = start_server_inner(&state, r#"{"players":[]}"#.to_string()).unwrap();
        assert!(update_server_inner(&state, "[]".to_string()).is_err());
        assert!(update_server_inner(&state, big).is_err());
        assert!(update_server_inner(&state, r#"{"players":[{"name":"A"}]}"#.to_string()).unwrap());
    }

    #[test]
    fn non_get_head_returns_405_and_head_omits_body() {
        let state = LanCompanionState::default();
        let info = start_server_inner(&state, r#"{"players":[]}"#.to_string()).unwrap();

        let post_resp = send_raw_request(
            info.port,
            b"POST /api/state HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\n\r\n{}",
        );
        assert!(post_resp.starts_with("HTTP/1.1 405 Method Not Allowed"));
        assert!(post_resp.contains("X-Content-Type-Options: nosniff"));

        let head_resp = send_raw_request(
            info.port,
            b"HEAD /api/state HTTP/1.1\r\nHost: localhost\r\n\r\n",
        );
        assert!(head_resp.starts_with("HTTP/1.1 200 OK"));
        let (_hdrs, body) = head_resp.split_once("\r\n\r\n").unwrap();
        assert!(body.is_empty());
    }

    #[test]
    fn slow_idle_client_does_not_block_second_client_and_drop_terminates_cleanly() {
        let state = LanCompanionState::default();
        let info = start_server_inner(&state, r#"{"title":"Fast","players":[]}"#.to_string()).unwrap();
        let port = info.port;

        // Open a slow idle client that sends nothing
        let slow_client = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();

        // A second client must get a fast response well before the 500ms slow-client timeout
        let t0 = Instant::now();
        let resp = send_raw_request(port, b"GET /api/state HTTP/1.1\r\nHost: localhost\r\n\r\n");
        let elapsed = t0.elapsed();
        assert!(resp.contains("200 OK"));
        assert!(resp.contains("Fast"));
        assert!(
            elapsed < Duration::from_millis(350),
            "second client took {elapsed:?} (blocked by slow client)"
        );

        drop(slow_client);

        // Drop RunningServer cleanly via state drop / take
        let t_drop = Instant::now();
        drop(state);
        assert!(t_drop.elapsed() < Duration::from_secs(1));
    }
}
