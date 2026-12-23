//! The two-part turn network (`tools/train_turn_split.py`, `tools/export_split_onnx.py`).
//!
//! A flop solve asks about the same turn boards on every pass; only the ranges and stacks change.
//! The board part runs once per set of boards and its answer is kept; the pass part is a few matrix
//! products on top. All leaves of a pass go through together, so each board's tables are read from
//! memory once per pass instead of once per leaf.

use crate::onnx_slot::{ort_session, NUM_COMBOS};
use rayon::prelude::*;
use riverline_solver::flop::{OracleOutput, TURN_CFV_INPUT_DIM, TURN_CFV_OUTPUT_DIM};
use riverline_solver::runouts::river_places;
use std::sync::Mutex;

const BOARD_OFFSET: usize = 2 * NUM_COMBOS;
/// The last two of the seven scalars describe the board, not the situation.
const BOARD_SCALARS_OFFSET: usize = TURN_CFV_INPUT_DIM - 2;
const BOARD_OUTPUTS: [&str; 4] = ["keys", "readout", "context", "unblocked"];

struct EncodedBoards {
    boards: Vec<[u8; 4]>,
    tables: Vec<ort::value::DynValue>,
}

pub struct SplitParts {
    board: Mutex<ort::session::Session>,
    pass: Mutex<ort::session::Session>,
    encoded: Mutex<Option<EncodedBoards>>,
}

/// The four cards of one feature row.
fn board_of(row: &[f32]) -> Result<[u8; 4], String> {
    let cards: Vec<u8> = (0..52u8).filter(|&c| row[BOARD_OFFSET + c as usize] > 0.5).collect();
    cards.try_into().map_err(|c: Vec<u8>| format!("A turn board needs four cards, got {}", c.len()))
}

fn tensor<const N: usize>(shape: [usize; N], data: Vec<f32>) -> Result<ort::value::DynValue, String> {
    ort::value::Tensor::from_array((shape, data))
        .map(|t| t.into_dyn())
        .map_err(|e| format!("Failed to build ORT input tensor: {e}"))
}

impl SplitParts {
    pub fn from_onnx_bytes(board: &[u8], pass: &[u8], threads: usize) -> Result<Self, String> {
        Ok(Self {
            board: Mutex::new(ort_session(board, threads, None)?),
            pass: Mutex::new(ort_session(pass, threads, None)?),
            encoded: Mutex::new(None),
        })
    }

    fn encode(&self, rows: &[f32], boards: Vec<[u8; 4]>) -> Result<EncodedBoards, String> {
        let n = boards.len();
        let mut one_hot = Vec::with_capacity(n * 52);
        let mut scalars = Vec::with_capacity(n * 2);
        for row in rows.chunks_exact(TURN_CFV_INPUT_DIM) {
            one_hot.extend_from_slice(&row[BOARD_OFFSET..BOARD_OFFSET + 52]);
            scalars.extend_from_slice(&row[BOARD_SCALARS_OFFSET..]);
        }
        let mut places = vec![0.0f32; n * NUM_COMBOS * 52];
        places.par_chunks_exact_mut(NUM_COMBOS * 52).zip(&boards).for_each(|(out, &b)| out.copy_from_slice(&river_places(b)));
        let mut session = self.board.lock().map_err(|_| "ORT session mutex poisoned".to_string())?;
        let mut outputs = session
            .run(ort::inputs![
                "board" => tensor([n, 52], one_hot)?,
                "board_scalars" => tensor([n, 2], scalars)?,
                "places" => tensor([n, NUM_COMBOS, 52], places)?,
            ])
            .map_err(|e| format!("ORT inference error: {e}"))?;
        let tables = BOARD_OUTPUTS
            .iter()
            .map(|name| outputs.remove(*name).ok_or_else(|| format!("The board part has no output `{name}`")))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(EncodedBoards { boards, tables })
    }

    /// Answers every batch; all of them ask about the same `rows` boards in the same order.
    pub fn eval(&self, batches: &[&[f32]], rows: usize) -> Result<Vec<OracleOutput>, String> {
        if batches.is_empty() {
            return Ok(Vec::new());
        }
        if batches.iter().any(|b| b.len() != rows * TURN_CFV_INPUT_DIM) {
            return Err("Invalid feature buffer length for the two-part network".to_string());
        }
        let boards = batches[0].chunks_exact(TURN_CFV_INPUT_DIM).map(board_of).collect::<Result<Vec<_>, _>>()?;
        for batch in &batches[1..] {
            for (row, board) in batch.chunks_exact(TURN_CFV_INPUT_DIM).zip(&boards) {
                if board_of(row)? != *board {
                    return Err("Every leaf of a pass must list the same turn boards".to_string());
                }
            }
        }
        let mut slot = self.encoded.lock().map_err(|_| "Board table mutex poisoned".to_string())?;
        if slot.as_ref().is_none_or(|e| e.boards != boards) {
            *slot = Some(self.encode(batches[0], boards)?);
        }
        let Some(encoded) = slot.as_ref() else {
            return Err("Board tables missing after encoding".to_string());
        };

        let leaves = batches.len();
        let mut x = vec![0.0f32; rows * leaves * TURN_CFV_INPUT_DIM];
        x.par_chunks_exact_mut(TURN_CFV_INPUT_DIM).enumerate().for_each(|(k, out)| {
            let (r, l) = (k / leaves, k % leaves);
            out.copy_from_slice(&batches[l][r * TURN_CFV_INPUT_DIM..(r + 1) * TURN_CFV_INPUT_DIM]);
        });
        let mut session = self.pass.lock().map_err(|_| "ORT session mutex poisoned".to_string())?;
        let outputs = session
            .run(ort::inputs![
                "keys" => &encoded.tables[0],
                "readout" => &encoded.tables[1],
                "context" => &encoded.tables[2],
                "unblocked" => &encoded.tables[3],
                "x" => tensor([rows, leaves, TURN_CFV_INPUT_DIM], x)?,
            ])
            .map_err(|e| format!("ORT inference error: {e}"))?;
        let read = |name: &str, want: usize| -> Result<&[f32], String> {
            let (_, data) = outputs[name].try_extract_tensor::<f32>().map_err(|e| format!("Unexpected ORT output: {e}"))?;
            if data.len() != want {
                return Err(format!("`{name}` has {} values, expected {want}", data.len()));
            }
            Ok(data)
        };
        let cfvs = read("cfvs", rows * leaves * TURN_CFV_OUTPUT_DIM)?;
        let ood = read("ood", rows * leaves)?;
        Ok((0..leaves)
            .into_par_iter()
            .map(|l| {
                let mut out = Vec::with_capacity(rows * TURN_CFV_OUTPUT_DIM);
                for r in 0..rows {
                    let at = (r * leaves + l) * TURN_CFV_OUTPUT_DIM;
                    out.extend_from_slice(&cfvs[at..at + TURN_CFV_OUTPUT_DIM]);
                }
                OracleOutput { cfvs: out, ood: Some((0..rows).map(|r| ood[r * leaves + l]).collect()) }
            })
            .collect())
    }
}
