//! Every finished solve, kept as one file each (`docs/DECISIONS.md` AL-38).
//!
//! A file starts with a readable header (what was asked, the headline, which solver made it), then
//! the strategy and the value of every action at each decision of the solved street. Rivers after a
//! turn are not kept: they are solved again from the turn. The files live apart from the study data,
//! so losing or removing them never touches a recorded hand.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

/// Raise this when a solver change moves the numbers; older solves then open only on request.
const SOLVER_VERSION: u32 = 1;
const MAGIC: &[u8; 8] = b"RLKEPT1\n";
const EXTENSION: &str = "solve";
const LIMIT_FILE: &str = "limit.txt";
const DEFAULT_LIMIT_BYTES: u64 = 1 << 30;
const MIN_LIMIT_BYTES: u64 = 50 << 20;
const MAX_HEADER_BYTES: usize = 1 << 20;
const MAX_QUESTION_BYTES: usize = 64 << 10;
/// Strategies are kept in 16 bits, a step of 0.0015 percent.
const FULL: f64 = u16::MAX as f64;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Street {
    Flop,
    Turn,
    River,
}

/// One decision: the strategy and, where the solver gives them, the values, both action times hand.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct KeptNode {
    pub strategy: Vec<f64>,
    pub values: Option<Vec<f64>>,
}

/// Decisions by node number; an entry without a strategy is a terminal node.
pub type KeptNodes = Vec<KeptNode>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NodeSize {
    len: u32,
    values: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Header {
    street: Street,
    version: String,
    saved_at_ms: u64,
    #[serde(default)]
    pinned: bool,
    /// The spot as the Solver room wrote it, so the room can load it again. Solves asked for by
    /// other rooms have none and are not listed.
    #[serde(default)]
    question: Option<Value>,
    response: Value,
    /// Empty once the strategy was dropped to make room.
    nodes: Vec<NodeSize>,
}

/// A kept solve as the list shows it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptSolveEntry {
    pub id: String,
    pub street: Street,
    pub saved_at_ms: u64,
    pub pinned: bool,
    pub question: Value,
    /// False when only the question and headline are left.
    pub complete: bool,
    pub older_version: bool,
    pub size_bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceUsed {
    /// The program with its networks.
    pub program_bytes: u64,
    /// Study data, settings and what the app's window keeps for itself.
    pub data_bytes: u64,
    pub solves_bytes: u64,
    pub solves_count: usize,
    pub limit_bytes: u64,
}

#[derive(Default)]
struct Notes {
    /// Questions told before their solve was written.
    questions: HashMap<String, Value>,
    /// The last solve of each street, which `describe` speaks about.
    latest: HashMap<&'static str, String>,
    /// A solve the user opened from the list: it may be from an older version.
    opened: Option<String>,
}

struct Inner {
    dir: PathBuf,
    notes: Mutex<Notes>,
}

#[derive(Clone)]
pub struct KeptSolves(Arc<Inner>);

fn street_name(street: Street) -> &'static str {
    match street {
        Street::Flop => "flop",
        Street::Turn => "turn",
        Street::River => "river",
    }
}

/// FNV-1a over 128 bits: the same question gives the same name on every computer and version.
fn id_of(street: Street, fingerprint: &[u8]) -> String {
    let mut h: u128 = 0x6c62272e07bb014262b821756295c58d;
    for &b in fingerprint {
        h = (h ^ u128::from(b)).wrapping_mul(0x0000000001000000000000000000013b);
    }
    format!("{}-{h:032x}", street_name(street))
}

fn is_id(id: &str) -> bool {
    id.split_once('-').is_some_and(|(street, hash)| {
        matches!(street, "flop" | "turn" | "river") && hash.len() == 32 && hash.bytes().all(|b| b.is_ascii_hexdigit())
    })
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn version_of(model: Option<&str>) -> String {
    match model {
        Some(m) => format!("{SOLVER_VERSION}/{m}"),
        None => SOLVER_VERSION.to_string(),
    }
}

/// Every file below `dir`, its exact length added up. What cannot be read counts as nothing.
pub fn folder_bytes(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => folder_bytes(&e.path()),
            // Asked of the path: a directory entry can show an old length for a file that is open.
            Ok(t) if t.is_file() => fs::metadata(e.path()).map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

fn encode(header: &Header, nodes: &[KeptNode]) -> Result<Vec<u8>, String> {
    let head = serde_json::to_vec(header).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(12 + head.len() + nodes.iter().map(|n| n.strategy.len() * 6).sum::<usize>());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(head.len() as u32).to_le_bytes());
    out.extend_from_slice(&head);
    for node in nodes {
        for v in &node.strategy {
            out.extend_from_slice(&((v.clamp(0.0, 1.0) * FULL).round() as u16).to_le_bytes());
        }
        for v in node.values.iter().flatten() {
            out.extend_from_slice(&(*v as f32).to_le_bytes());
        }
    }
    Ok(out)
}

/// The header and where the strategies start.
fn read_header(mut from: impl Read) -> Option<Header> {
    let mut start = [0u8; 12];
    from.read_exact(&mut start).ok()?;
    let len = u32::from_le_bytes(start[8..].try_into().ok()?) as usize;
    if &start[..8] != MAGIC || len > MAX_HEADER_BYTES {
        return None;
    }
    let mut head = vec![0u8; len];
    from.read_exact(&mut head).ok()?;
    serde_json::from_slice(&head).ok()
}

fn decode(bytes: &[u8]) -> Option<(Header, KeptNodes)> {
    let mut rest = bytes;
    let header = read_header(&mut rest)?;
    let mut nodes = Vec::with_capacity(header.nodes.len());
    let mut take = |n: usize| -> Option<&[u8]> {
        let (a, b) = (rest.len() >= n).then(|| rest.split_at(n))?;
        rest = b;
        Some(a)
    };
    for size in &header.nodes {
        let len = size.len as usize;
        let strategy = take(len * 2)?.chunks_exact(2).map(|c| f64::from(u16::from_le_bytes([c[0], c[1]])) / FULL).collect();
        let values = if size.values {
            Some(take(len * 4)?.chunks_exact(4).map(|c| f64::from(f32::from_le_bytes([c[0], c[1], c[2], c[3]]))).collect())
        } else {
            None
        };
        nodes.push(KeptNode { strategy, values });
    }
    rest.is_empty().then_some((header, nodes))
}

impl KeptSolves {
    pub fn new(dir: PathBuf) -> Self {
        Self(Arc::new(Inner { dir, notes: Mutex::default() }))
    }

    fn notes(&self) -> MutexGuard<'_, Notes> {
        self.0.notes.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn path(&self, id: &str) -> PathBuf {
        self.0.dir.join(format!("{id}.{EXTENSION}"))
    }

    fn write(&self, id: &str, bytes: &[u8]) -> Result<(), String> {
        let tmp = self.0.dir.join(format!("{id}.tmp"));
        fs::create_dir_all(&self.0.dir)
            .and_then(|()| fs::write(&tmp, bytes))
            .and_then(|()| fs::rename(&tmp, self.path(id)))
            .map_err(|e| {
                let _ = fs::remove_file(&tmp);
                format!("The solve could not be kept: {e}")
            })
    }

    /// The kept answer to this exact question, if there is a whole one from this solver version.
    pub fn find<R: DeserializeOwned>(&self, street: Street, fingerprint: &[u8], model: Option<&str>) -> Option<(R, KeptNodes)> {
        let id = id_of(street, fingerprint);
        let mut notes = self.notes();
        let opened = notes.opened.take_if(|o| *o == id).is_some();
        let (header, nodes) = decode(&fs::read(self.path(&id)).ok()?)?;
        if nodes.is_empty() || !(opened || header.version == version_of(model)) {
            return None;
        }
        let response = serde_json::from_value(header.response).ok()?;
        notes.latest.insert(street_name(street), id);
        Some((response, nodes))
    }

    /// Notes that a solve is on screen, before the slower part of writing it down.
    pub fn begin(&self, street: Street, fingerprint: &[u8]) {
        self.notes().latest.insert(street_name(street), id_of(street, fingerprint));
    }

    pub fn keep(&self, street: Street, fingerprint: &[u8], model: Option<&str>, response: &impl Serialize, nodes: &[KeptNode]) -> Result<(), String> {
        let id = id_of(street, fingerprint);
        let mut notes = self.notes();
        let before = fs::File::open(self.path(&id)).ok().and_then(read_header);
        let header = Header {
            street,
            version: version_of(model),
            saved_at_ms: now_ms(),
            pinned: before.as_ref().is_some_and(|h| h.pinned),
            question: notes.questions.remove(&id).or(before.and_then(|h| h.question)),
            response: serde_json::to_value(response).map_err(|e| e.to_string())?,
            nodes: nodes.iter().map(|n| NodeSize { len: n.strategy.len() as u32, values: n.values.is_some() }).collect(),
        };
        self.write(&id, &encode(&header, nodes)?)?;
        self.make_room();
        Ok(())
    }

    fn change(&self, id: &str, change: impl FnOnce(&mut Header, &mut KeptNodes)) -> Result<bool, String> {
        let Some((mut header, mut nodes)) = fs::read(self.path(id)).ok().and_then(|b| decode(&b)) else { return Ok(false) };
        change(&mut header, &mut nodes);
        self.write(id, &encode(&header, &nodes)?)?;
        Ok(true)
    }

    /// Tells what the latest solve of a street was about, in the words of the Solver room.
    pub fn describe(&self, street: Street, question: Value) -> Result<(), String> {
        if !question.is_object() || question.to_string().len() > MAX_QUESTION_BYTES {
            return Err("This spot cannot be kept.".to_string());
        }
        let mut notes = self.notes();
        let Some(id) = notes.latest.get(street_name(street)).cloned() else { return Ok(()) };
        // A spot brought back from a backup has a placeholder with no answer; this solve replaces it.
        let mut pinned = false;
        for (other, _, h) in self.files() {
            if other != id && h.nodes.is_empty() && h.question.as_ref() == Some(&question) {
                pinned |= h.pinned;
                let _ = fs::remove_file(self.path(&other));
            }
        }
        let attach = |h: &mut Header| {
            h.question = Some(question.clone());
            h.pinned |= pinned;
        };
        if !self.change(&id, |h, _| attach(h))? {
            notes.questions.insert(id, question);
        }
        Ok(())
    }

    /// A pinned spot from a backup: the question only, to be solved again when opened.
    pub fn restore(&self, street: Street, question: Value) -> Result<bool, String> {
        if !question.is_object() || question.to_string().len() > MAX_QUESTION_BYTES {
            return Ok(false);
        }
        let _notes = self.notes();
        if self.files().iter().any(|(_, _, h)| h.question.as_ref() == Some(&question)) {
            return Ok(false);
        }
        let id = id_of(street, question.to_string().as_bytes());
        let header = Header {
            street,
            version: version_of(None),
            saved_at_ms: now_ms(),
            pinned: true,
            question: Some(question),
            response: Value::Null,
            nodes: Vec::new(),
        };
        self.write(&id, &encode(&header, &[])?)?;
        Ok(true)
    }

    fn files(&self) -> Vec<(String, u64, Header)> {
        let Ok(entries) = fs::read_dir(&self.0.dir) else { return Vec::new() };
        entries
            .flatten()
            .filter_map(|e| {
                let id = e.file_name().to_str()?.strip_suffix(&format!(".{EXTENSION}"))?.to_string();
                let header = is_id(&id).then(|| fs::File::open(e.path()).ok().and_then(read_header))??;
                Some((id, fs::metadata(e.path()).ok()?.len(), header))
            })
            .collect()
    }

    pub fn list(&self, model: Option<&str>) -> Vec<KeptSolveEntry> {
        let mut all: Vec<KeptSolveEntry> = self
            .files()
            .into_iter()
            .filter_map(|(id, size_bytes, h)| {
                let current = version_of(if h.street == Street::Flop { model } else { None });
                Some(KeptSolveEntry {
                    id,
                    street: h.street,
                    saved_at_ms: h.saved_at_ms,
                    pinned: h.pinned,
                    question: h.question?,
                    complete: !h.nodes.is_empty(),
                    older_version: h.version != current,
                    size_bytes,
                })
            })
            .collect();
        all.sort_by_key(|e| (!e.pinned, std::cmp::Reverse(e.saved_at_ms)));
        all
    }

    pub fn limit(&self) -> u64 {
        fs::read_to_string(self.0.dir.join(LIMIT_FILE)).ok().and_then(|t| t.trim().parse().ok()).unwrap_or(DEFAULT_LIMIT_BYTES)
    }

    /// Drops the oldest unpinned strategies until the rest fits. What was asked stays in the list.
    fn make_room(&self) {
        let limit = self.limit();
        let mut used = folder_bytes(&self.0.dir);
        if used <= limit {
            return;
        }
        let mut files = self.files();
        files.retain(|(_, _, h)| !h.pinned && !h.nodes.is_empty());
        files.sort_by_key(|(_, _, h)| h.saved_at_ms);
        for (id, size, header) in files {
            if used <= limit {
                break;
            }
            let done = if header.question.is_some() {
                self.change(&id, |h, nodes| {
                    h.nodes.clear();
                    nodes.clear();
                })
                .is_ok()
            } else {
                fs::remove_file(self.path(&id)).is_ok()
            };
            if done {
                used -= size - fs::metadata(self.path(&id)).map_or(0, |m| m.len());
            }
        }
    }
}

fn known(id: &str) -> Result<&str, String> {
    is_id(id).then_some(id).ok_or_else(|| "Unknown solve.".to_string())
}

fn loaded_model(state: &crate::solver_commands::NativeSolverState) -> Option<String> {
    state.active_oracle.lock().ok()?.as_ref().map(|o| o.model_name().to_string())
}

#[tauri::command]
pub async fn list_kept_solves(kept: State<'_, KeptSolves>, solver: State<'_, crate::solver_commands::NativeSolverState>) -> Result<Vec<KeptSolveEntry>, String> {
    let (kept, model) = (kept.inner().clone(), loaded_model(&solver));
    tauri::async_runtime::spawn_blocking(move || kept.list(model.as_deref())).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn describe_kept_solve(kept: State<'_, KeptSolves>, street: Street, question: Value) -> Result<(), String> {
    let kept = kept.inner().clone();
    tauri::async_runtime::spawn_blocking(move || kept.describe(street, question)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_kept_solve(kept: State<'_, KeptSolves>, street: Street, question: Value) -> Result<bool, String> {
    let kept = kept.inner().clone();
    tauri::async_runtime::spawn_blocking(move || kept.restore(street, question)).await.map_err(|e| e.to_string())?
}

/// The next solve of this exact spot may answer from the kept file even if an older solver made it.
#[tauri::command]
pub fn open_kept_solve(kept: State<'_, KeptSolves>, id: String) -> Result<(), String> {
    kept.notes().opened = Some(known(&id)?.to_string());
    Ok(())
}

#[tauri::command]
pub async fn pin_kept_solve(kept: State<'_, KeptSolves>, id: String, pinned: bool) -> Result<(), String> {
    known(&id)?;
    let kept = kept.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _notes = kept.notes();
        kept.change(&id, |h, _| h.pinned = pinned).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Removes one solve, or all of them when no id is given.
#[tauri::command]
pub async fn remove_kept_solves(kept: State<'_, KeptSolves>, id: Option<String>) -> Result<(), String> {
    let kept = kept.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _notes = kept.notes();
        let ids = match id {
            Some(id) => vec![known(&id)?.to_string()],
            None => fs::read_dir(&kept.0.dir)
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(|e| e.file_name().to_str()?.strip_suffix(&format!(".{EXTENSION}")).map(str::to_string))
                .filter(|id| is_id(id))
                .collect(),
        };
        for id in ids {
            match fs::remove_file(kept.path(&id)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("The solve could not be removed: {e}")),
                _ => {}
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_kept_solves_limit(kept: State<'_, KeptSolves>, limit_bytes: u64) -> Result<(), String> {
    let kept = kept.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _notes = kept.notes();
        fs::create_dir_all(&kept.0.dir)
            .and_then(|()| fs::write(kept.0.dir.join(LIMIT_FILE), limit_bytes.max(MIN_LIMIT_BYTES).to_string()))
            .map_err(|e| format!("The limit could not be saved: {e}"))?;
        kept.make_room();
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Exactly how many bytes Riverline's own files take on this computer.
#[tauri::command]
pub async fn space_used(app: tauri::AppHandle, kept: State<'_, KeptSolves>) -> Result<SpaceUsed, String> {
    use tauri::Manager;
    let kept = kept.inner().clone();
    let program = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).ok_or("The program folder was not found.")?;
    let mut data: Vec<PathBuf> = [app.path().app_data_dir(), app.path().app_local_data_dir()].into_iter().flatten().collect();
    data.dedup();
    tauri::async_runtime::spawn_blocking(move || {
        let solves_bytes = folder_bytes(&kept.0.dir);
        SpaceUsed {
            program_bytes: folder_bytes(&program),
            data_bytes: data.iter().map(|d| folder_bytes(d)).sum::<u64>().saturating_sub(solves_bytes),
            solves_bytes,
            solves_count: kept.files().len(),
            limit_bytes: kept.limit(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn store(name: &str) -> KeptSolves {
        let dir = std::env::temp_dir().join(format!("riverline-kept-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        KeptSolves::new(dir)
    }

    fn nodes(hands: usize) -> KeptNodes {
        let strategy: Vec<f64> = (0..2 * hands).map(|i| if i < hands { 0.3 } else { 0.7 }).collect();
        let mut values: Vec<f64> = (0..2 * hands).map(|i| i as f64 * 0.25 - 1.0).collect();
        values[0] = f64::NAN;
        vec![KeptNode { strategy: strategy.clone(), values: Some(values) }, KeptNode::default(), KeptNode { strategy, values: None }]
    }

    #[test]
    fn a_kept_solve_comes_back_after_a_restart() {
        let first = store("restart");
        first.begin(Street::Turn, b"spot");
        first.describe(Street::Turn, json!({"b": ["As"]})).unwrap();
        first.keep(Street::Turn, b"spot", None, &json!({"ev": 1.5}), &nodes(10)).unwrap();

        let again = KeptSolves::new(first.0.dir.clone());
        let (response, back) = again.find::<Value>(Street::Turn, b"spot", None).expect("kept");
        assert_eq!(response, json!({"ev": 1.5}));
        assert!((back[0].strategy[0] - 0.3).abs() < 1e-5 && (back[2].strategy[15] - 0.7).abs() < 1e-5);
        let values = back[0].values.as_ref().unwrap();
        assert!(values[0].is_nan() && values[5] == 0.25);
        assert!(back[1].strategy.is_empty() && back[2].values.is_none());
        assert_eq!(again.list(None)[0].question, json!({"b": ["As"]}));
        assert!(again.find::<Value>(Street::Turn, b"other", None).is_none());
        assert!(again.find::<Value>(Street::River, b"spot", None).is_none());
        fs::remove_dir_all(&first.0.dir).unwrap();
    }

    #[test]
    fn an_older_solve_opens_only_when_asked_for() {
        let s = store("older");
        s.begin(Street::Flop, b"spot");
        s.keep(Street::Flop, b"spot", Some("old-net"), &json!(1), &nodes(4)).unwrap();
        s.describe(Street::Flop, json!({})).unwrap();
        assert!(s.find::<Value>(Street::Flop, b"spot", Some("new-net")).is_none());
        let entry = s.list(Some("new-net")).remove(0);
        assert!(entry.older_version && entry.complete);
        s.notes().opened = Some(entry.id);
        assert!(s.find::<Value>(Street::Flop, b"spot", Some("new-net")).is_some());
        assert!(s.find::<Value>(Street::Flop, b"spot", Some("new-net")).is_none(), "asked once, answered once");
        fs::remove_dir_all(&s.0.dir).unwrap();
    }

    #[test]
    fn the_oldest_unpinned_strategies_make_room_and_their_questions_stay() {
        let s = store("room");
        for (i, spot) in [b"a", b"b", b"c"].into_iter().enumerate() {
            s.begin(Street::River, spot);
            s.describe(Street::River, json!({"n": i})).unwrap();
            s.keep(Street::River, spot, None, &json!(i), &nodes(2000)).unwrap();
            let id = id_of(Street::River, spot);
            s.change(&id, |h, _| {
                h.saved_at_ms = i as u64;
                h.pinned = i == 0;
            })
            .unwrap();
        }
        let one = folder_bytes(&s.0.dir) / 3;
        fs::write(s.0.dir.join(LIMIT_FILE), (one * 5 / 2).to_string()).unwrap();
        s.make_room();
        assert!(folder_bytes(&s.0.dir) <= one * 5 / 2);
        let left: Vec<(Value, bool)> = s.list(None).into_iter().map(|e| (e.question["n"].clone(), e.complete)).collect();
        assert_eq!(left, vec![(json!(0), true), (json!(2), true), (json!(1), false)]);
        assert!(s.find::<Value>(Street::River, b"b", None).is_none());
        fs::remove_dir_all(&s.0.dir).unwrap();
    }

    #[test]
    fn a_spot_from_a_backup_is_replaced_by_its_solve() {
        let s = store("backup");
        assert!(s.restore(Street::River, json!({"b": 1})).unwrap());
        assert!(!s.restore(Street::River, json!({"b": 1})).unwrap());
        assert!(!s.list(None)[0].complete);
        s.begin(Street::River, b"spot");
        s.keep(Street::River, b"spot", None, &json!(1), &nodes(10)).unwrap();
        s.describe(Street::River, json!({"b": 1})).unwrap();
        let all = s.list(None);
        assert!(all.len() == 1 && all[0].complete && all[0].pinned);
        fs::remove_dir_all(&s.0.dir).unwrap();
    }

    #[test]
    fn a_damaged_file_is_a_spot_to_solve_again() {
        let s = store("damaged");
        s.keep(Street::River, b"spot", None, &json!(1), &nodes(10)).unwrap();
        let path = s.path(&id_of(Street::River, b"spot"));
        let bytes = fs::read(&path).unwrap();
        for cut in [0, 5, 40, bytes.len() - 1] {
            fs::write(&path, &bytes[..cut]).unwrap();
            assert!(s.find::<Value>(Street::River, b"spot", None).is_none());
        }
        assert!(!is_id("river-../../x") && !is_id("..") && is_id(&id_of(Street::Flop, b"")));
        fs::remove_dir_all(&s.0.dir).unwrap();
    }
}
