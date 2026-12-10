//! Phase 4 ONNX neural leaf evaluator slot.
//! Matches `tools/train_turn_mlp.py` (`RTSD` v1 / `golden_v1`):
//!   input tensor:  `[1, 2711]` f32 (board one-hot + normalized SPR + OOP/IP 1326 reaches)
//!   output tensor: `[1, 2652]` f32 (pot-normalized OOP & IP 1326-combo CFVs, zero-sum conserved)
//!
//! When `TurnCfvMlp` passes the Locked-Flop Regret gate and is exported to `int8` ONNX,
//! enable `--features onnx` in `src-tauri/Cargo.toml` and wire `ort::Session` here with zero frontend changes.

use serde::Serialize;

pub const TURN_CFV_INPUT_DIM: usize = 2711;
pub const TURN_CFV_OUTPUT_DIM: usize = 2652;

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
