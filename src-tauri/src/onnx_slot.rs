//! Phase 4 pure-Rust ONNX neural leaf evaluator (`tract-onnx`) + AES-256-GCM in-memory `.rlm` decryptor.
//! Matches `tools/train_turn_mlp.py` (`RTSD` v1 / `golden_v1`):
//!   input tensor:  `[batch, 2711]` f32 (OOP/IP 1326 reaches + board one-hot + 7 scalars)
//!   output tensor: `[batch, 2652]` f32 (pot-normalized OOP & IP 1326-combo CFVs, zero-sum conserved)
//!
//! Security model:
//!   Trained `.onnx` weights are packed with `tools/pack_model.py` into `.rlm` files
//!   (`RLM1` magic + 12-byte nonce + AES-256-GCM ciphertext + 16-byte auth tag).
//!   At runtime, `decrypt_rlm_to_memory` decrypts weights strictly into a RAM `Vec<u8>`
//!   and feeds them directly to `tract_onnx` via `std::io::Cursor` so plaintext `.onnx`
//!   weights never touch disk.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use riverline_solver::flop::{TurnCfvLeafOracle, TURN_CFV_INPUT_DIM, TURN_CFV_OUTPUT_DIM};
use serde::Serialize;
use std::path::Path;

pub const RLM_MAGIC: &[u8; 4] = b"RLM1";
pub const RLM_NONCE_LEN: usize = 12;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnnxSlotStatus {
    pub feature_enabled: bool,
    pub loaded_model_path: Option<String>,
    pub input_dim: usize,
    pub output_dim: usize,
}

pub fn default_onnx_status() -> OnnxSlotStatus {
    OnnxSlotStatus {
        feature_enabled: cfg!(feature = "onnx"),
        loaded_model_path: None,
        input_dim: TURN_CFV_INPUT_DIM,
        output_dim: TURN_CFV_OUTPUT_DIM,
    }
}

/// Parses a 64-character hex string into a 32-byte AES-256 key.
pub fn parse_hex_key_32(hex: &str) -> Result<[u8; 32], String> {
    let clean = hex.trim();
    if clean.len() != 64 {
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

/// Decrypts an authenticated `.rlm` (AES-256-GCM) model blob strictly into RAM.
/// Rejects invalid headers or any tampered ciphertext bytes.
pub fn decrypt_rlm_to_memory(encrypted: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, String> {
    let header_len = RLM_MAGIC.len() + RLM_NONCE_LEN;
    if encrypted.len() < header_len + 16 {
        return Err("Encrypted model blob is too short or corrupted.".to_string());
    }
    if &encrypted[..4] != RLM_MAGIC {
        return Err("Invalid model header (expected RLM1).".to_string());
    }
    let nonce = Nonce::from_slice(&encrypted[4..header_len]);
    let ciphertext = &encrypted[header_len..];
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|_| "Invalid AES-256-GCM key length.".to_string())?;
    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "Model authentication failed (wrong key or tampered file).".to_string())
}

/// Reads an `.rlm` file from disk and decrypts it strictly into RAM.
pub fn load_encrypted_rlm_file(path: &Path, key: &[u8; 32]) -> Result<Vec<u8>, String> {
    let raw = std::fs::read(path)
        .map_err(|e| format!("Failed to read encrypted model {}: {e}", path.display()))?;
    decrypt_rlm_to_memory(&raw, key)
}

#[cfg(feature = "onnx")]
pub struct TractTurnOracle {
    model_name: String,
    plan: tract_onnx::prelude::TypedRunnableModel<tract_onnx::prelude::TypedModel>,
}

#[cfg(feature = "onnx")]
impl TractTurnOracle {
    /// Compiles an ONNX model directly from an in-memory byte slice (plaintext never hits disk).
    pub fn from_onnx_bytes(onnx_bytes: &[u8], model_name: String) -> Result<Self, String> {
        use tract_onnx::prelude::*;
        let mut cursor = std::io::Cursor::new(onnx_bytes);
        let model = tract_onnx::onnx()
            .model_for_read(&mut cursor)
            .map_err(|e| format!("Failed to parse ONNX graph: {e}"))?
            .with_input_fact(0, f32::fact([1, TURN_CFV_INPUT_DIM]).into())
            .map_err(|e| format!("Failed to bind ONNX input shape [1, {TURN_CFV_INPUT_DIM}]: {e}"))?;
        let plan = model
            .into_optimized()
            .map_err(|e| format!("Failed to optimize ONNX graph: {e}"))?
            .into_runnable()
            .map_err(|e| format!("Failed to build ONNX runnable plan: {e}"))?;
        Ok(Self { model_name, plan })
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

        let bytes = if is_encrypted {
            let env_key = std::env::var("RIVERLINE_MODEL_KEY").ok();
            let raw_hex = hex_key
                .or(env_key.as_deref())
                .ok_or_else(|| "Missing decryption key for encrypted .rlm model.".to_string())?;
            let key = parse_hex_key_32(raw_hex)?;
            load_encrypted_rlm_file(path, &key)?
        } else {
            std::fs::read(path)
                .map_err(|e| format!("Failed to read ONNX model {}: {e}", path.display()))?
        };
        Self::from_onnx_bytes(&bytes, name)
    }

    pub fn model_name(&self) -> &str {
        &self.model_name
    }
}

#[cfg(feature = "onnx")]
impl TurnCfvLeafOracle for TractTurnOracle {
    fn eval_turn_batch(&self, features_flat: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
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
        let arr = outputs[0]
            .to_array_view::<f32>()
            .map_err(|e| format!("Unexpected ONNX output dtype: {e}"))?;
        Ok(arr.iter().copied().collect())
    }
}

#[cfg(not(feature = "onnx"))]
pub struct TractTurnOracle {
    model_name: String,
}

#[cfg(not(feature = "onnx"))]
impl TractTurnOracle {
    pub fn from_path(_path: &Path, _hex_key: Option<&str>) -> Result<Self, String> {
        Err("ONNX runtime feature is disabled in this build.".to_string())
    }

    pub fn model_name(&self) -> &str {
        &self.model_name
    }
}

#[cfg(not(feature = "onnx"))]
impl TurnCfvLeafOracle for TractTurnOracle {
    fn eval_turn_batch(&self, _features_flat: &[f32], _batch_size: usize) -> Result<Vec<f32>, String> {
        Err("ONNX runtime feature is disabled in this build.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rlm_aes256_gcm_roundtrip_and_tamper_rejection() {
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

        let mut bad = blob.clone();
        let last = bad.len() - 1;
        bad[last] ^= 0x01;
        assert!(decrypt_rlm_to_memory(&bad, &key).is_err());
    }
}
