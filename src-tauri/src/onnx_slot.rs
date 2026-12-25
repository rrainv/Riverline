//! Pure-Rust ONNX neural leaf evaluator (`tract-onnx`) + AES-256-GCM in-memory `.rlm` decryptor.
//! Matches `tools/train_turn_mlp.py` (`RTSD` v1):
//!   input tensor:   `[batch, 2711]` f32 (OOP/IP 1326 reaches + board one-hot + 7 scalars)
//!   output 0:       `[batch, 2652]` f32 (pot-normalized OOP & IP 1326-combo CFVs)
//!   output 1 (opt): `[batch]` or `[batch, 1]` f32 out-of-distribution score (Mahalanobis distance
//!                   in the penultimate layer, computed inside the graph by `export_turn_onnx.py`)
//!
//! `.rlm` container formats:
//!   `RLM1`: magic + 12-byte nonce + AES-256-GCM ciphertext (+16-byte tag). No metadata.
//!   `RLM2`: magic + u32 LE metadata length + metadata JSON + 12-byte nonce + ciphertext (+tag).
//!           The magic, length and metadata are authenticated as AAD, so edited metadata is rejected.
//!
//! Security note: the decryption key is supplied by the caller (UI argument or the
//! `RIVERLINE_MODEL_KEY` environment variable). A key that ships on the user's machine only
//! obscures the weights. GCM authentication protects integrity; it does not enforce licensing.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
#[cfg(any(feature = "ort-runtime", feature = "onnx"))]
use riverline_solver::flop::{LeafQuestion, OracleOutput, TurnQuestions};
use riverline_solver::flop::{TurnCfvLeafOracle, TURN_CFV_INPUT_DIM, TURN_CFV_OUTPUT_DIM};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub(crate) const NUM_COMBOS: usize = TURN_CFV_OUTPUT_DIM / 2;
/// Most threads a two-part network uses; its matrix products are limited by memory, not cores.
#[cfg(feature = "ort-runtime")]
const SPLIT_THREADS: usize = 8;

pub const RLM_MAGIC: &[u8; 4] = b"RLM1";
pub const RLM2_MAGIC: &[u8; 4] = b"RLM2";
pub const RLM_NONCE_LEN: usize = 12;
const RLM_TAG_LEN: usize = 16;
const MAX_METADATA_BYTES: usize = 64 * 1024;

/// What a model was trained on. Travels inside the authenticated `RLM2` header.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelMetadata {
    pub schema: u32,
    /// Bet abstraction the training spots used (`golden_v1`, `rich_v1`, `golden_v2`).
    pub abstraction: String,
    /// Input layout identifier, currently `turn-v1-2711`.
    pub feature_layout: String,
    /// True when trained at rake 0 only (the current oracle is rake-free).
    pub rake_free: bool,
    pub trained_spr_min: f64,
    pub trained_spr_max: f64,
    pub trained_pot_min: f64,
    pub trained_pot_max: f64,
    /// Largest rake percentage and cap (bb) seen in training; 0 for rake-free models.
    #[serde(default)]
    pub trained_rake_pct_max: f64,
    #[serde(default)]
    pub trained_rake_cap_bb_max: f64,
    #[serde(default)]
    pub arch: String,
    pub train_spots: u64,
    pub label_iters: u32,
    #[serde(default)]
    pub val_w_mae_pct: Option<f64>,
    /// Score above which a row counts as out of distribution.
    #[serde(default)]
    pub ood_threshold: Option<f32>,
    /// True when the ONNX graph has a second (OOD score) output.
    #[serde(default)]
    pub ood_output: bool,
    #[serde(default)]
    pub zero_sum: String,
    #[serde(default)]
    pub exporter: String,
}

impl ModelMetadata {
    pub fn validate(&self) -> Result<(), String> {
        if self.schema != 1 {
            return Err(format!(
                "Unsupported model metadata schema {} (expected 1).",
                self.schema
            ));
        }
        let abs = self.abstraction.trim();
        if abs.is_empty() || abs.eq_ignore_ascii_case("unknown") {
            return Err(format!(
                "Model metadata has invalid abstraction '{}'.",
                self.abstraction
            ));
        }
        if self.feature_layout != "turn-v1-2711" {
            return Err(format!("Unsupported feature layout '{}' (expected turn-v1-2711).", self.feature_layout));
        }
        if !(self.trained_spr_min.is_finite()
            && self.trained_spr_max.is_finite()
            && self.trained_pot_min.is_finite()
            && self.trained_pot_max.is_finite())
            || self.trained_spr_min > self.trained_spr_max
            || self.trained_pot_min > self.trained_pot_max
        {
            return Err("Model metadata has an invalid trained SPR/pot range.".to_string());
        }
        if !self.trained_rake_pct_max.is_finite()
            || self.trained_rake_pct_max < 0.0
            || !self.trained_rake_cap_bb_max.is_finite()
            || self.trained_rake_cap_bb_max < 0.0
        {
            return Err("Model metadata has an invalid trained rake range.".to_string());
        }
        if let Some(th) = self.ood_threshold {
            if !th.is_finite() {
                return Err("Model metadata has a non-finite OOD threshold.".to_string());
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnnxSlotStatus {
    pub feature_enabled: bool,
    pub loaded_model_path: Option<String>,
    pub input_dim: usize,
    pub output_dim: usize,
    pub metadata: Option<ModelMetadata>,
    pub has_ood_output: bool,
}

pub fn default_onnx_status() -> OnnxSlotStatus {
    OnnxSlotStatus {
        feature_enabled: cfg!(any(feature = "ort-runtime", feature = "onnx")),
        loaded_model_path: None,
        input_dim: TURN_CFV_INPUT_DIM,
        output_dim: TURN_CFV_OUTPUT_DIM,
        metadata: None,
        has_ood_output: false,
    }
}

/// Parses a 64-character hex string into a 32-byte AES-256 key.
pub fn parse_hex_key_32(hex: &str) -> Result<[u8; 32], String> {
    let clean = hex.trim();
    if clean.len() != 64 || !clean.is_ascii() {
        return Err(format!(
            "Invalid AES-256 key hex length: expected 64 hex chars, got {}",
            clean.len()
        ));
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        out[i] = u8::from_str_radix(&clean[i * 2..i * 2 + 2], 16)
            .map_err(|_| format!("Invalid hex byte at offset {}", i * 2))?;
    }
    Ok(out)
}

/// Decrypts an authenticated `.rlm` (`RLM1` or `RLM2`) into RAM and returns the ONNX bytes plus
/// any metadata. Rejects bad headers, tampered ciphertext and tampered metadata.
pub fn decrypt_rlm(encrypted: &[u8], key: &[u8; 32]) -> Result<(Vec<u8>, Option<ModelMetadata>), String> {
    if encrypted.len() < 4 {
        return Err("Encrypted model blob is too short or corrupted.".to_string());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Invalid AES-256-GCM key length.".to_string())?;
    let auth_fail = || "Model authentication failed (wrong key or tampered file).".to_string();

    if &encrypted[..4] == RLM_MAGIC {
        let header_len = RLM_MAGIC.len() + RLM_NONCE_LEN;
        if encrypted.len() < header_len + RLM_TAG_LEN {
            return Err("Encrypted model blob is too short or corrupted.".to_string());
        }
        let nonce = Nonce::from_slice(&encrypted[4..header_len]);
        let plain = cipher.decrypt(nonce, &encrypted[header_len..]).map_err(|_| auth_fail())?;
        return Ok((plain, None));
    }

    if &encrypted[..4] == RLM2_MAGIC {
        if encrypted.len() < 8 {
            return Err("Encrypted model blob is too short or corrupted.".to_string());
        }
        let meta_len = u32::from_le_bytes([encrypted[4], encrypted[5], encrypted[6], encrypted[7]]) as usize;
        if meta_len == 0 || meta_len > MAX_METADATA_BYTES {
            return Err("Model metadata length is invalid.".to_string());
        }
        let aad_end = 8 + meta_len;
        let ct_start = aad_end + RLM_NONCE_LEN;
        if encrypted.len() < ct_start + RLM_TAG_LEN {
            return Err("Encrypted model blob is too short or corrupted.".to_string());
        }
        let nonce = Nonce::from_slice(&encrypted[aad_end..ct_start]);
        let plain = cipher
            .decrypt(nonce, Payload { msg: &encrypted[ct_start..], aad: &encrypted[..aad_end] })
            .map_err(|_| auth_fail())?;
        // Only parse metadata after the AAD authenticated.
        let meta: ModelMetadata = serde_json::from_slice(&encrypted[8..aad_end])
            .map_err(|e| format!("Model metadata is not valid JSON: {e}"))?;
        meta.validate()?;
        return Ok((plain, Some(meta)));
    }

    Err("Invalid model header (expected RLM1 or RLM2).".to_string())
}

/// Reads the metadata the exporter writes next to a plain `.onnx` file: `<name>.manifest.json`,
/// or `<name without _int8>.manifest.json` for the INT8 variant. Unlike `RLM2` this is not
/// authenticated: it describes our own model and is used to gate coverage (trained pot and SPR
/// box, rake limits, out-of-distribution score), not to enforce licensing (`AF-3`, `AF-5`).
/// A manifest that is present but invalid is an error, so a bad file never silently turns the
/// checks off. No manifest at all gives `None` (an uncharacterized model).
pub fn read_sidecar_metadata(model_path: &Path) -> Result<Option<ModelMetadata>, String> {
    let Some(stem) = model_path.file_stem().and_then(|s| s.to_str()) else {
        return Ok(None);
    };
    let dir = model_path.parent().unwrap_or_else(|| Path::new("."));
    let mut names = vec![format!("{stem}.manifest.json")];
    if let Some(base) = stem.strip_suffix("_int8") {
        names.push(format!("{base}.manifest.json"));
    }
    for name in names {
        let manifest = dir.join(&name);
        if !manifest.is_file() {
            continue;
        }
        let bytes = std::fs::read(&manifest)
            .map_err(|e| format!("Failed to read model manifest {}: {e}", manifest.display()))?;
        if bytes.len() > MAX_METADATA_BYTES {
            return Err(format!("Model manifest {} is too large.", manifest.display()));
        }
        let meta: ModelMetadata = serde_json::from_slice(&bytes)
            .map_err(|e| format!("Model manifest {} is not valid: {e}", manifest.display()))?;
        meta.validate()?;
        return Ok(Some(meta));
    }
    Ok(None)
}

/// Backwards-compatible helper: decrypts and drops metadata.
pub fn decrypt_rlm_to_memory(encrypted: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, String> {
    decrypt_rlm(encrypted, key).map(|(bytes, _)| bytes)
}

/// Reads an `.rlm` file from disk and decrypts it strictly into RAM.
pub fn load_encrypted_rlm_file(path: &Path, key: &[u8; 32]) -> Result<(Vec<u8>, Option<ModelMetadata>), String> {
    let raw = std::fs::read(path)
        .map_err(|e| format!("Failed to read encrypted model {}: {e}", path.display()))?;
    decrypt_rlm(&raw, key)
}

#[cfg(feature = "ort-runtime")]
fn ort_environment() -> Result<&'static ort::environment::Environment, String> {
    static ORT_ENV: std::sync::OnceLock<ort::environment::Environment> =
        std::sync::OnceLock::new();
    static INIT_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    if let Some(env) = ORT_ENV.get() {
        return Ok(env);
    }
    let _guard = INIT_LOCK
        .lock()
        .map_err(|_| "ORT environment init lock poisoned".to_string())?;
    if let Some(env) = ORT_ENV.get() {
        return Ok(env);
    }
    let exe_dll = std::env::current_exe().ok().and_then(|p| {
        let dir = p.parent()?;
        let direct = dir.join("onnxruntime.dll");
        if direct.is_file() {
            return Some(direct);
        }
        let res = dir.join("resources").join("onnxruntime.dll");
        if res.is_file() {
            return Some(res);
        }
        None
    });
    let env_dll = std::env::var("ORT_DYLIB_PATH")
        .ok()
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_file());
    #[cfg(test)]
    let test_dll = {
        let p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("onnxruntime.dll");
        p.is_file().then_some(p)
    };
    #[cfg(not(test))]
    let test_dll: Option<std::path::PathBuf> = None;
    // Prefer Riverline's bundled DLL next to the executable over any global ORT_DYLIB_PATH.
    let builder = if let Some(dll) = exe_dll.or(env_dll).or(test_dll) {
        ort::init_from(&dll)
            .map_err(|e| format!("Failed to load ONNX Runtime DLL {}: {e}", dll.display()))?
    } else {
        ort::init()
    };
    let env = builder
        .build()
        .map_err(|e| format!("Failed to initialize ONNX Runtime environment: {e}"))?;
    Ok(ORT_ENV.get_or_init(|| env))
}

/// How many copies of the model to keep for side by side calls, and the threads each one uses.
///
/// Measured on a 22-thread laptop, one flop solve: 1 copy on 8 threads 26.5 s and 170 MB peak,
/// 3 on 4 threads 20 s and 300 MB, 5 on 3 threads 18.5 s and 430 MB, 9 on 2 threads 17 s and
/// 680 MB. The answers are identical in every case. Other machines are not measured.
#[cfg(feature = "ort-runtime")]
fn model_workers(cores: usize) -> (usize, usize) {
    let workers = (cores / 4).clamp(1, 5);
    let threads = if workers == 1 { cores.clamp(1, 8) } else { (cores / workers).clamp(1, 3) };
    (workers, threads)
}

/// One ORT session over an in-memory graph.
#[cfg(feature = "ort-runtime")]
pub(crate) fn ort_session(
    onnx_bytes: &[u8],
    threads: usize,
    shared: Option<&ort::session::builder::PrepackedWeights>,
) -> Result<ort::session::Session, String> {
    let mut builder = ort::session::Session::builder(ort_environment()?)
        .map_err(|e| format!("Failed to create ORT session builder: {e}"))?
        // All graph optimisations (fusions, constant folding, layout), one sequential
        // inter-op lane so ORT's pools do not compete with the solver's own threads.
        .with_optimization_level(ort::session::builder::GraphOptimizationLevel::All)
        .map_err(|e| format!("Failed to configure ORT graph optimisation: {e}"))?
        .with_parallel_execution(false)
        .map_err(|e| format!("Failed to configure ORT execution mode: {e}"))?
        .with_inter_threads(1)
        .map_err(|e| format!("Failed to configure ORT threads: {e}"))?
        .with_intra_threads(threads)
        .map_err(|e| format!("Failed to configure ORT threads: {e}"))?;
    if let Some(weights) = shared {
        builder = builder.with_prepacked_weights(weights).map_err(|e| format!("Failed to share ORT weights: {e}"))?;
    }
    builder.commit_from_memory(onnx_bytes).map_err(|e| format!("Failed to load ONNX graph in ORT: {e}"))
}

#[cfg(feature = "ort-runtime")]
pub struct TractTurnOracle {
    model_name: String,
    /// One session per worker (see `model_workers`). A flop pass asks for about nine leaves at
    /// once, and several side by side finish sooner than one after another on more threads.
    sessions: Vec<std::sync::Mutex<ort::session::Session>>,
    /// Set for a two-part network, which then answers instead of `sessions`.
    split: Option<crate::split_oracle::SplitParts>,
    metadata: Option<ModelMetadata>,
    has_ood_output: bool,
}

#[cfg(feature = "ort-runtime")]
impl TractTurnOracle {
    /// Loads an ONNX model directly from an in-memory byte slice into ONNX Runtime (`ort`),
    /// so decrypted `.rlm` plaintext never touches disk. Runs a batch-of-3 self-test at load.
    pub fn from_onnx_bytes(
        onnx_bytes: &[u8],
        model_name: String,
        metadata: Option<ModelMetadata>,
    ) -> Result<Self, String> {
        let (workers, threads) = model_workers(std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4));
        // Weights laid out for the kernels once and shared, so a copy costs less memory.
        let shared = ort::session::builder::PrepackedWeights::new();
        let mut sessions = Vec::with_capacity(workers);
        for _ in 0..workers {
            sessions.push(std::sync::Mutex::new(ort_session(onnx_bytes, threads, Some(&shared))?));
        }

        let mut oracle = Self {
            model_name,
            sessions,
            split: None,
            metadata,
            has_ood_output: false,
        };

        let probe_rows = 3usize;
        let probe = vec![0.0f32; probe_rows * TURN_CFV_INPUT_DIM];
        let (cfvs, ood) = oracle
            .run_batch(&probe, probe_rows)
            .map_err(|e| format!("Model self-test failed (batch {probe_rows}): {e}"))?;
        if cfvs.len() != probe_rows * TURN_CFV_OUTPUT_DIM {
            return Err(format!(
                "Model self-test: expected {} output values for batch {probe_rows}, got {}",
                probe_rows * TURN_CFV_OUTPUT_DIM,
                cfvs.len()
            ));
        }
        oracle.has_ood_output = ood.is_some();
        if let Some(meta) = &oracle.metadata {
            if meta.ood_output && !oracle.has_ood_output {
                return Err("Metadata declares an OOD output but the ONNX graph has only one output.".to_string());
            }
        }
        Ok(oracle)
    }

    /// Loads a two-part network (see `split_oracle`) and checks it on two boards and three leaves.
    fn from_split_bytes(
        board: &[u8],
        pass: &[u8],
        model_name: String,
        metadata: Option<ModelMetadata>,
    ) -> Result<Self, String> {
        let threads = std::env::var("ORT_INTRA_THREADS")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or_else(|| std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4))
            .clamp(1, SPLIT_THREADS);
        let split = crate::split_oracle::SplitParts::from_onnx_bytes(board, pass, threads)?;
        let mut probe = vec![0.0f32; 2 * TURN_CFV_INPUT_DIM];
        for (row, cards) in [[0usize, 5, 14, 31], [3, 17, 40, 50]].iter().enumerate() {
            for card in cards {
                probe[row * TURN_CFV_INPUT_DIM + 2 * NUM_COMBOS + card] = 1.0;
            }
        }
        let answers = split.eval(&[&probe, &probe, &probe], 2).map_err(|e| format!("Model self-test failed: {e}"))?;
        if answers.iter().any(|a| a.cfvs.iter().any(|v| !v.is_finite())) {
            return Err("Model self-test returned a non-finite value".to_string());
        }
        Ok(Self { model_name, sessions: Vec::new(), split: Some(split), metadata, has_ood_output: true })
    }

    pub fn from_path(path: &Path, hex_key: Option<&str>) -> Result<Self, String> {
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("turn_cfv.rlm")
            .to_string();
        let is_encrypted = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("rlm"))
            .unwrap_or(false);

        let (bytes, metadata) = if is_encrypted {
            let env_key = std::env::var("RIVERLINE_MODEL_KEY").ok();
            let raw_hex = hex_key
                .or(env_key.as_deref())
                .ok_or_else(|| "Missing decryption key for encrypted .rlm model.".to_string())?;
            let key = parse_hex_key_32(raw_hex)?;
            load_encrypted_rlm_file(path, &key)?
        } else {
            let b = std::fs::read(path)
                .map_err(|e| format!("Failed to read ONNX model {}: {e}", path.display()))?;
            (b, read_sidecar_metadata(path)?)
        };
        if metadata.as_ref().is_some_and(|m| m.arch == "split") {
            if is_encrypted {
                return Err("Two-part models are only supported as plain .onnx files.".to_string());
            }
            let pass_path = path.with_extension("pass.onnx");
            let pass = std::fs::read(&pass_path)
                .map_err(|e| format!("Failed to read ONNX model {}: {e}", pass_path.display()))?;
            return Self::from_split_bytes(&bytes, &pass, name, metadata);
        }
        Self::from_onnx_bytes(&bytes, name, metadata)
    }

    pub fn model_name(&self) -> &str {
        &self.model_name
    }

    pub fn metadata(&self) -> Option<&ModelMetadata> {
        self.metadata.as_ref()
    }

    pub fn has_ood_output(&self) -> bool {
        self.has_ood_output
    }

    fn run_batch(&self, features_flat: &[f32], batch_size: usize) -> Result<(Vec<f32>, Option<Vec<f32>>), String> {
        self.run_batch_on(0, features_flat, batch_size)
    }

    fn run_batch_on(
        &self,
        worker: usize,
        features_flat: &[f32],
        batch_size: usize,
    ) -> Result<(Vec<f32>, Option<Vec<f32>>), String> {
        if let Some(split) = &self.split {
            let mut answers = split.eval(&[features_flat], batch_size)?;
            return answers.pop().map(|a| (a.cfvs, a.ood)).ok_or_else(|| "The model gave no answer".to_string());
        }
        if features_flat.len() != batch_size * TURN_CFV_INPUT_DIM {
            return Err(format!(
                "Invalid feature buffer length: expected {}, got {}",
                batch_size * TURN_CFV_INPUT_DIM,
                features_flat.len()
            ));
        }
        let input_tensor = ort::value::TensorRef::from_array_view((
            [batch_size, TURN_CFV_INPUT_DIM],
            features_flat,
        ))
        .map_err(|e| format!("Failed to build ORT input tensor: {e}"))?;

        let mut sess = self.sessions[worker]
            .lock()
            .map_err(|_| "ORT session mutex poisoned".to_string())?;
        let outputs = sess
            .run(ort::inputs![input_tensor])
            .map_err(|e| format!("ORT inference error: {e}"))?;

        let (_shape, cfv_slice) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Unexpected ORT output dtype: {e}"))?;
        let cfvs = cfv_slice.to_vec();

        let ood = if outputs.len() >= 2 {
            let (_oshape, ood_slice) = outputs[1]
                .try_extract_tensor::<f32>()
                .map_err(|e| format!("Unexpected ORT OOD output dtype: {e}"))?;
            if ood_slice.len() != batch_size {
                return Err(format!("OOD output has {} values, expected {batch_size}", ood_slice.len()));
            }
            Some(ood_slice.to_vec())
        } else {
            None
        };
        Ok((cfvs, ood))
    }
}

#[cfg(feature = "ort-runtime")]
impl TurnCfvLeafOracle for TractTurnOracle {
    fn eval_turn_batch(&self, features_flat: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
        self.run_batch(features_flat, batch_size).map(|(c, _)| c)
    }

    fn eval_turn_batch_scored(&self, features_flat: &[f32], batch_size: usize) -> Result<OracleOutput, String> {
        let (cfvs, ood) = self.run_batch(features_flat, batch_size)?;
        Ok(OracleOutput { cfvs, ood })
    }

    fn answer_leaves(&self, turns: &TurnQuestions, leaves: &[LeafQuestion]) -> Result<Vec<OracleOutput>, String> {
        match &self.split {
            Some(split) => split.answer(turns, leaves),
            None => riverline_solver::flop::answer_from_full_rows(self, turns, leaves),
        }
    }

    fn eval_turn_batches_scored(&self, batches: &[Vec<f32>], batch_size: usize) -> Result<Vec<OracleOutput>, String> {
        if let Some(split) = &self.split {
            return split.eval(&batches.iter().map(Vec::as_slice).collect::<Vec<_>>(), batch_size);
        }
        let next = std::sync::atomic::AtomicUsize::new(0);
        let done: Vec<std::sync::OnceLock<Result<OracleOutput, String>>> =
            batches.iter().map(|_| std::sync::OnceLock::new()).collect();
        std::thread::scope(|scope| {
            for worker in 0..self.sessions.len().min(batches.len()) {
                let (next, done) = (&next, &done);
                scope.spawn(move || loop {
                    let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    let Some(batch) = batches.get(i) else { break };
                    let _ = done[i].set(
                        self.run_batch_on(worker, batch, batch_size)
                            .map(|(cfvs, ood)| OracleOutput { cfvs, ood }),
                    );
                });
            }
        });
        done.into_iter()
            .map(|slot| slot.into_inner().unwrap_or_else(|| Err("A model worker stopped early".to_string())))
            .collect()
    }
}

#[cfg(all(feature = "onnx", not(feature = "ort-runtime")))]
pub struct TractTurnOracle {
    model_name: String,
    plan: tract_onnx::prelude::TypedRunnableModel<tract_onnx::prelude::TypedModel>,
    metadata: Option<ModelMetadata>,
    has_ood_output: bool,
}

#[cfg(all(feature = "onnx", not(feature = "ort-runtime")))]
impl TractTurnOracle {
    /// Compiles an ONNX model directly from an in-memory byte slice (plaintext never hits disk).
    /// The batch dimension stays symbolic, and a batch-of-3 self-test runs at load so a model that
    /// cannot serve the solver's `[49, 2711]` calls is rejected here, not mid-solve.
    pub fn from_onnx_bytes(
        onnx_bytes: &[u8],
        model_name: String,
        metadata: Option<ModelMetadata>,
    ) -> Result<Self, String> {
        use tract_onnx::prelude::*;
        let mut cursor = std::io::Cursor::new(onnx_bytes);
        let model = tract_onnx::onnx()
            .model_for_read(&mut cursor)
            .map_err(|e| format!("Failed to parse ONNX graph: {e}"))?;
        let plan = model
            .into_optimized()
            .map_err(|e| format!("Failed to optimize ONNX graph: {e}"))?
            .into_runnable()
            .map_err(|e| format!("Failed to build ONNX runnable plan: {e}"))?;
        let mut oracle = Self { model_name, plan, metadata, has_ood_output: false };

        let probe_rows = 3usize;
        let probe = vec![0.0f32; probe_rows * TURN_CFV_INPUT_DIM];
        let (cfvs, ood) = oracle
            .run_batch(&probe, probe_rows)
            .map_err(|e| format!("Model self-test failed (batch {probe_rows}): {e}"))?;
        if cfvs.len() != probe_rows * TURN_CFV_OUTPUT_DIM {
            return Err(format!(
                "Model self-test: expected {} output values for batch {probe_rows}, got {}",
                probe_rows * TURN_CFV_OUTPUT_DIM,
                cfvs.len()
            ));
        }
        oracle.has_ood_output = ood.is_some();
        if let Some(meta) = &oracle.metadata {
            if meta.ood_output && !oracle.has_ood_output {
                return Err("Metadata declares an OOD output but the ONNX graph has only one output.".to_string());
            }
        }
        Ok(oracle)
    }

    pub fn from_path(path: &Path, hex_key: Option<&str>) -> Result<Self, String> {
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("turn_cfv.rlm")
            .to_string();
        let is_encrypted = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("rlm"))
            .unwrap_or(false);

        let (bytes, metadata) = if is_encrypted {
            let env_key = std::env::var("RIVERLINE_MODEL_KEY").ok();
            let raw_hex = hex_key
                .or(env_key.as_deref())
                .ok_or_else(|| "Missing decryption key for encrypted .rlm model.".to_string())?;
            let key = parse_hex_key_32(raw_hex)?;
            load_encrypted_rlm_file(path, &key)?
        } else {
            let b = std::fs::read(path)
                .map_err(|e| format!("Failed to read ONNX model {}: {e}", path.display()))?;
            (b, read_sidecar_metadata(path)?)
        };
        Self::from_onnx_bytes(&bytes, name, metadata)
    }

    pub fn model_name(&self) -> &str {
        &self.model_name
    }

    pub fn metadata(&self) -> Option<&ModelMetadata> {
        self.metadata.as_ref()
    }

    pub fn has_ood_output(&self) -> bool {
        self.has_ood_output
    }

    fn run_batch(&self, features_flat: &[f32], batch_size: usize) -> Result<(Vec<f32>, Option<Vec<f32>>), String> {
        use tract_onnx::prelude::*;
        if features_flat.len() != batch_size * TURN_CFV_INPUT_DIM {
            return Err(format!(
                "Invalid feature buffer length: expected {}, got {}",
                batch_size * TURN_CFV_INPUT_DIM,
                features_flat.len()
            ));
        }
        let input = tract_onnx::prelude::tract_ndarray::Array2::from_shape_vec(
            (batch_size, TURN_CFV_INPUT_DIM),
            features_flat.to_vec(),
        )
        .map_err(|e| format!("Failed to shape ONNX input tensor: {e}"))?;
        let outputs = self
            .plan
            .run(tvec!(input.into_tensor().into()))
            .map_err(|e| format!("ONNX inference error: {e}"))?;
        let cfvs: Vec<f32> = outputs[0]
            .to_array_view::<f32>()
            .map_err(|e| format!("Unexpected ONNX output dtype: {e}"))?
            .iter()
            .copied()
            .collect();
        let ood = if outputs.len() >= 2 {
            let v: Vec<f32> = outputs[1]
                .to_array_view::<f32>()
                .map_err(|e| format!("Unexpected OOD output dtype: {e}"))?
                .iter()
                .copied()
                .collect();
            if v.len() != batch_size {
                return Err(format!("OOD output has {} values, expected {batch_size}", v.len()));
            }
            Some(v)
        } else {
            None
        };
        Ok((cfvs, ood))
    }
}

#[cfg(all(feature = "onnx", not(feature = "ort-runtime")))]
impl TurnCfvLeafOracle for TractTurnOracle {
    fn eval_turn_batch(&self, features_flat: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
        self.run_batch(features_flat, batch_size).map(|(c, _)| c)
    }

    fn eval_turn_batch_scored(&self, features_flat: &[f32], batch_size: usize) -> Result<OracleOutput, String> {
        let (cfvs, ood) = self.run_batch(features_flat, batch_size)?;
        Ok(OracleOutput { cfvs, ood })
    }
}

#[cfg(not(any(feature = "ort-runtime", feature = "onnx")))]
pub struct TractTurnOracle {
    model_name: String,
}

#[cfg(not(any(feature = "ort-runtime", feature = "onnx")))]
impl TractTurnOracle {
    pub fn from_path(_path: &Path, _hex_key: Option<&str>) -> Result<Self, String> {
        Err("ONNX runtime feature is disabled in this build.".to_string())
    }

    pub fn model_name(&self) -> &str {
        &self.model_name
    }

    pub fn metadata(&self) -> Option<&ModelMetadata> {
        None
    }

    pub fn has_ood_output(&self) -> bool {
        false
    }
}

#[cfg(not(any(feature = "ort-runtime", feature = "onnx")))]
impl TurnCfvLeafOracle for TractTurnOracle {
    fn eval_turn_batch(&self, _features_flat: &[f32], _batch_size: usize) -> Result<Vec<f32>, String> {
        Err("ONNX runtime feature is disabled in this build.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sidecar_manifest_beside_a_plain_onnx_supplies_metadata() {
        let onnx = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/slice_scale_ood.onnx");
        let meta = read_sidecar_metadata(&onnx).unwrap().expect("fixture has a manifest");
        assert!(meta.ood_output);
        meta.validate().unwrap();
    }

    /// The model that ships in the installer. If its manifest stops describing a model the flop
    /// solver can use, this fails before a release is built.
    #[test]
    fn shipped_model_has_a_valid_manifest_for_the_golden_v2_flop() {
        let onnx = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/models/C4_split_1024x3_int8.onnx");
        assert!(onnx.is_file(), "shipped model missing: {}", onnx.display());
        assert!(onnx.with_extension("pass.onnx").is_file(), "the shipped model needs both of its parts");
        let meta = read_sidecar_metadata(&onnx).unwrap().expect("shipped model has a manifest");
        assert_eq!(meta.abstraction, "golden_v2");
        assert_eq!(meta.feature_layout, "turn-v1-2711");
        assert!(meta.ood_output, "the shipped model must carry the out-of-distribution output");
        assert!(meta.ood_threshold.is_some());
        assert!(!meta.rake_free, "the shipped model was trained with rake");
        assert!(meta.trained_spr_min > 0.0 && meta.trained_spr_max > meta.trained_spr_min);
        assert!(meta.trained_pot_min > 0.0 && meta.trained_pot_max > meta.trained_pot_min);
    }

    #[test]
    fn int8_name_falls_back_to_the_fp32_manifest_and_no_manifest_is_none() {
        let dir = std::env::temp_dir().join(format!("riverline_sidecar_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/slice_scale_ood.manifest.json");
        std::fs::copy(&manifest, dir.join("student.manifest.json")).unwrap();
        let found = read_sidecar_metadata(&dir.join("student_int8.onnx")).unwrap();
        assert!(found.is_some());
        assert!(read_sidecar_metadata(&dir.join("other.onnx")).unwrap().is_none());
        std::fs::write(dir.join("broken.manifest.json"), b"{ not json").unwrap();
        assert!(read_sidecar_metadata(&dir.join("broken.onnx")).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    fn sample_meta() -> ModelMetadata {
        ModelMetadata {
            schema: 1,
            abstraction: "golden_v1".to_string(),
            feature_layout: "turn-v1-2711".to_string(),
            rake_free: true,
            trained_spr_min: 0.35,
            trained_spr_max: 10.0,
            trained_pot_min: 4.0,
            trained_pot_max: 40.0,
            trained_rake_pct_max: 0.0,
            trained_rake_cap_bb_max: 0.0,
            arch: "flat".to_string(),
            train_spots: 105_270,
            label_iters: 200,
            val_w_mae_pct: Some(3.57),
            ood_threshold: Some(40.0),
            ood_output: false,
            zero_sum: "valid_opp".to_string(),
            exporter: "test".to_string(),
        }
    }

    fn pack_v2(key: &[u8; 32], nonce: [u8; 12], plaintext: &[u8], meta: &ModelMetadata) -> Vec<u8> {
        let meta_json = serde_json::to_vec(meta).unwrap();
        let mut head = Vec::new();
        head.extend_from_slice(RLM2_MAGIC);
        head.extend_from_slice(&(meta_json.len() as u32).to_le_bytes());
        head.extend_from_slice(&meta_json);
        let cipher = Aes256Gcm::new_from_slice(key).unwrap();
        let ct = cipher
            .encrypt(Nonce::from_slice(&nonce), Payload { msg: plaintext, aad: &head })
            .unwrap();
        let mut blob = head;
        blob.extend_from_slice(&nonce);
        blob.extend_from_slice(&ct);
        blob
    }

    #[test]
    fn rlm1_aes256_gcm_roundtrip_and_tamper_rejection() {
        let key = [0x42u8; 32];
        let nonce_bytes = [0x11u8; 12];
        let plaintext = b"fake-onnx-model-weights-payload";
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let ct = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), plaintext.as_ref())
            .unwrap();
        let mut blob = Vec::new();
        blob.extend_from_slice(RLM_MAGIC);
        blob.extend_from_slice(&nonce_bytes);
        blob.extend_from_slice(&ct);

        let dec = decrypt_rlm_to_memory(&blob, &key).unwrap();
        assert_eq!(dec, plaintext);
        let (_, meta) = decrypt_rlm(&blob, &key).unwrap();
        assert!(meta.is_none());

        let mut bad = blob.clone();
        let last = bad.len() - 1;
        bad[last] ^= 0x01;
        assert!(decrypt_rlm_to_memory(&bad, &key).is_err());
    }

    #[test]
    fn rlm2_roundtrip_returns_metadata() {
        let key = [0x07u8; 32];
        let blob = pack_v2(&key, [0x22; 12], b"onnx-bytes", &sample_meta());
        let (plain, meta) = decrypt_rlm(&blob, &key).unwrap();
        assert_eq!(plain, b"onnx-bytes");
        let meta = meta.unwrap();
        assert_eq!(meta.abstraction, "golden_v1");
        assert_eq!(meta.train_spots, 105_270);
    }

    #[test]
    fn rlm2_rejects_edited_metadata_and_wrong_key() {
        let key = [0x07u8; 32];
        let blob = pack_v2(&key, [0x22; 12], b"onnx-bytes", &sample_meta());

        // Flip one byte inside the metadata JSON (change a digit of the SPR range).
        let mut edited = blob.clone();
        let pos = edited.iter().position(|&b| b == b'3').unwrap();
        assert!(pos > 8);
        edited[pos] = b'4';
        assert!(decrypt_rlm(&edited, &key).unwrap_err().contains("authentication failed"));

        assert!(decrypt_rlm(&blob, &[0x08u8; 32]).is_err());
    }

    #[test]
    fn rlm2_rejects_truncated_and_oversized_metadata_length() {
        let key = [0x07u8; 32];
        let blob = pack_v2(&key, [0x22; 12], b"onnx-bytes", &sample_meta());
        assert!(decrypt_rlm(&blob[..10], &key).is_err());
        let mut huge = blob.clone();
        huge[4..8].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(decrypt_rlm(&huge, &key).unwrap_err().contains("length"));
    }

    #[test]
    fn metadata_validation_rejects_bad_layout_and_range() {
        let mut m = sample_meta();
        m.feature_layout = "other".to_string();
        assert!(m.validate().is_err());
        let mut m = sample_meta();
        m.trained_spr_min = 20.0;
        assert!(m.validate().is_err());
        let mut m = sample_meta();
        m.schema = 2;
        assert!(m.validate().is_err());
        let mut m = sample_meta();
        m.abstraction = "".to_string();
        assert!(m.validate().is_err());
        let mut m = sample_meta();
        m.abstraction = "unknown".to_string();
        assert!(m.validate().is_err());
        let mut m = sample_meta();
        m.ood_threshold = Some(f32::NAN);
        assert!(m.validate().is_err());
        let mut m = sample_meta();
        m.trained_rake_pct_max = -0.01;
        assert!(m.validate().is_err());
        let mut m = sample_meta();
        m.trained_rake_cap_bb_max = -1.0;
        assert!(m.validate().is_err());
        assert!(sample_meta().validate().is_ok());
    }

    #[test]
    fn hex_key_parsing() {
        assert!(parse_hex_key_32(&"ab".repeat(32)).is_ok());
        assert!(parse_hex_key_32("zz").is_err());
        assert!(parse_hex_key_32(&"é".repeat(32)).is_err());
    }

    #[cfg(any(feature = "ort-runtime", feature = "onnx"))]
    mod tract_fixture {
        use super::*;

        // Fixture: Slice(input[:, :2652]) * 0.5 -> "cfvs"; ReduceMean(input, axis 1) -> "ood".
        // Generated by `tools/make_test_onnx.py`.
        const SLICE_ONNX: &[u8] = include_bytes!("../tests/fixtures/slice_scale_ood.onnx");

        #[test]
        fn real_onnx_serves_batch_of_49_with_ood_output() {
            let oracle = TractTurnOracle::from_onnx_bytes(SLICE_ONNX, "fixture".to_string(), None).unwrap();
            assert!(oracle.has_ood_output());
            let batch = 49usize;
            let mut feats = vec![0.0f32; batch * TURN_CFV_INPUT_DIM];
            for b in 0..batch {
                feats[b * TURN_CFV_INPUT_DIM] = 2.0 + b as f32; // first combo reach feature
                feats[b * TURN_CFV_INPUT_DIM + 5] = 4.0;
            }
            let out = oracle.eval_turn_batch_scored(&feats, batch).unwrap();
            assert_eq!(out.cfvs.len(), batch * TURN_CFV_OUTPUT_DIM);
            for b in 0..batch {
                assert!((out.cfvs[b * TURN_CFV_OUTPUT_DIM] - 0.5 * (2.0 + b as f32)).abs() < 1e-5);
                assert!((out.cfvs[b * TURN_CFV_OUTPUT_DIM + 5] - 2.0).abs() < 1e-5);
            }
            let ood = out.ood.unwrap();
            assert_eq!(ood.len(), batch);
            let expect0 = (2.0 + 4.0) / TURN_CFV_INPUT_DIM as f32;
            assert!((ood[0] - expect0).abs() < 1e-6);
        }

        /// `slice_scale_ood.rlm` was written by `tools/pack_model.py` (Python) with key 0x11 x32, so this
        /// proves the Python writer and the Rust reader agree on the RLM2 layout and AAD.
        #[test]
        fn rlm2_written_by_python_loads_with_metadata_and_runs() {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/slice_scale_ood.rlm");
            let key_hex = "11".repeat(32);
            let oracle = TractTurnOracle::from_path(&path, Some(&key_hex)).unwrap();
            let meta = oracle.metadata().expect("RLM2 carries metadata");
            assert_eq!(meta.abstraction, "golden_v1");
            assert_eq!(meta.train_spots, 1000);
            assert!(meta.ood_output && oracle.has_ood_output());
            let feats = vec![1.0f32; 2 * TURN_CFV_INPUT_DIM];
            let out = oracle.eval_turn_batch_scored(&feats, 2).unwrap();
            assert_eq!(out.cfvs.len(), 2 * TURN_CFV_OUTPUT_DIM);
            assert!((out.cfvs[0] - 0.5).abs() < 1e-6);
            // Wrong key must fail authentication.
            assert!(TractTurnOracle::from_path(&path, Some(&"22".repeat(32))).is_err());
        }

        #[test]
        fn single_output_model_serves_batches_and_rejects_a_false_ood_claim() {
            const PLAIN: &[u8] = include_bytes!("../tests/fixtures/slice_scale.onnx");
            let oracle = TractTurnOracle::from_onnx_bytes(PLAIN, "plain".to_string(), None).unwrap();
            assert!(!oracle.has_ood_output());
            let out = oracle
                .eval_turn_batch_scored(&vec![1.0f32; 49 * TURN_CFV_INPUT_DIM], 49)
                .unwrap();
            assert_eq!(out.cfvs.len(), 49 * TURN_CFV_OUTPUT_DIM);
            assert!(out.ood.is_none());

            let mut meta: ModelMetadata = serde_json::from_str(
                &std::fs::read_to_string(
                    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/slice_scale_ood.manifest.json"),
                )
                .unwrap(),
            )
            .unwrap();
            meta.ood_output = true;
            let err = TractTurnOracle::from_onnx_bytes(PLAIN, "plain".to_string(), Some(meta)).err().unwrap();
            assert!(err.contains("OOD output"), "{err}");
        }

        #[test]
        fn wrong_buffer_length_is_an_error_not_a_panic() {
            let oracle = TractTurnOracle::from_onnx_bytes(SLICE_ONNX, "fixture".to_string(), None).unwrap();
            assert!(oracle.eval_turn_batch(&[0.0; 10], 49).is_err());
        }

        #[test]
        fn garbage_bytes_fail_to_load() {
            assert!(TractTurnOracle::from_onnx_bytes(b"not an onnx file", "x".to_string(), None).is_err());
        }
    }
}
