//! Phase 4 ONNX neural leaf evaluator slot + AES-256-GCM in-memory `.rlm` model decryptor.
//! Matches `tools/train_turn_mlp.py` (`RTSD` v1 / `golden_v1`):
//!   input tensor:  `[1, 2711]` f32 (board one-hot + normalized SPR + OOP/IP 1326 reaches)
//!   output tensor: `[1, 2652]` f32 (pot-normalized OOP & IP 1326-combo CFVs, zero-sum conserved)
//!
//! Security model:
//!   Trained `.onnx` weights are packed with `tools/pack_model.py` into `.rlm` files
//!   (`RLM1` magic + 12-byte nonce + AES-256-GCM ciphertext + 16-byte auth tag).
//!   At runtime, `decrypt_rlm_to_memory` decrypts weights strictly into a RAM `Vec<u8>`
//!   (to pass into `ort::Session::builder()?.commit_from_memory(&bytes)`), so plaintext
//!   `.onnx` weights never touch disk.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use serde::Serialize;
use std::path::Path;

pub const TURN_CFV_INPUT_DIM: usize = 2711;
pub const TURN_CFV_OUTPUT_DIM: usize = 2652;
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

pub trait TurnLeafEvaluator: Send + Sync {
    fn model_name(&self) -> &str;
    fn evaluate_turn_cfvs(&self, input_2711: &[f32]) -> Result<Vec<f32>, String>;
}

pub fn default_onnx_status() -> OnnxSlotStatus {
    OnnxSlotStatus {
        feature_enabled: cfg!(feature = "onnx"),
        loaded_model_path: None,
        input_dim: TURN_CFV_INPUT_DIM,
        output_dim: TURN_CFV_OUTPUT_DIM,
    }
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

        // Tamper 1 byte -> must reject
        let mut bad = blob.clone();
        let last = bad.len() - 1;
        bad[last] ^= 0x01;
        assert!(decrypt_rlm_to_memory(&bad, &key).is_err());
    }
}
