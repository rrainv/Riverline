//! The two-part turn network (`tools/train_turn_split.py`, `tools/export_split_onnx.py`).
//!
//! A flop solve asks about the same turn boards on every pass; only the ranges and stacks change.
//! The board part runs once per set of boards and its answer is kept, for the hands somebody holds:
//! the others change nothing and nobody asks about them. The pass part is a few matrix products on
//! top. All leaves of a pass go through together, so each board's tables are read from
//! memory once per pass instead of once per leaf.

use crate::onnx_slot::{ort_session, NUM_COMBOS};
use rayon::prelude::*;
use riverline_solver::flop::{board_scalars, LeafQuestion, OracleOutput, TurnQuestions, TURN_CFV_INPUT_DIM};
use riverline_solver::runouts::river_places;
use std::sync::Mutex;

const BOARD_OFFSET: usize = 2 * NUM_COMBOS;
const SCALARS_OFFSET: usize = BOARD_OFFSET + 52;
/// How many scalars describe the situation.
const PASS_SCALARS: usize = 5;
const BOARD_OUTPUTS: [&str; 4] = ["keys", "readout", "context", "unblocked"];

struct EncodedBoards {
    turns: TurnQuestions,
    /// `BOARD_OUTPUTS` for those hands, then which two cards each one is.
    tables: Vec<ort::value::DynValue>,
}

/// The two cards of every combo, in combo order.
fn combo_cards() -> &'static [(u8, u8)] {
    static CARDS: std::sync::OnceLock<Vec<(u8, u8)>> = std::sync::OnceLock::new();
    CARDS.get_or_init(|| (0..52u8).flat_map(|a| (a + 1..52).map(move |b| (a, b))).collect())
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

    fn encode(&self, turns: &TurnQuestions) -> Result<EncodedBoards, String> {
        let (n, longest) = (turns.boards.len(), turns.places);
        let mut one_hot = vec![0.0f32; n * 52];
        for (row, board) in one_hot.chunks_exact_mut(52).zip(&turns.boards) {
            board.iter().for_each(|&c| row[c as usize] = 1.0);
        }
        let scalars = turns.boards.iter().flat_map(board_scalars).collect();
        let mut places = vec![0.0f32; n * NUM_COMBOS * 52];
        places
            .par_chunks_exact_mut(NUM_COMBOS * 52)
            .zip(&turns.boards)
            .for_each(|(out, &b)| out.copy_from_slice(&river_places(b)));
        let mut session = self.board.lock().map_err(|_| "ORT session mutex poisoned".to_string())?;
        let mut outputs = session
            .run(ort::inputs![
                "board" => tensor([n, 52], one_hot)?,
                "board_scalars" => tensor([n, 2], scalars)?,
                "places" => tensor([n, NUM_COMBOS, 52], places)?,
            ])
            .map_err(|e| format!("ORT inference error: {e}"))?;
        let mut tables = Vec::with_capacity(BOARD_OUTPUTS.len() + 1);
        for name in BOARD_OUTPUTS {
            let table = outputs.remove(name).ok_or_else(|| format!("The board part has no output `{name}`"))?;
            if name == "context" {
                tables.push(table);
                continue;
            }
            let (_, all) = table.try_extract_tensor::<f32>().map_err(|e| format!("Unexpected ORT output: {e}"))?;
            let width = all.len() / (n * NUM_COMBOS);
            if width == 0 || all.len() != n * NUM_COMBOS * width {
                return Err(format!("`{name}` has {} values for {n} boards", all.len()));
            }
            let mut held = vec![0.0f32; n * longest * width];
            for (b, list) in turns.hands.iter().enumerate() {
                for (k, &h) in list.iter().enumerate() {
                    let (to, from) = ((b * longest + k) * width, (b * NUM_COMBOS + h as usize) * width);
                    held[to..to + width].copy_from_slice(&all[from..from + width]);
                }
            }
            tables.push(if width == 1 { tensor([n, longest], held)? } else { tensor([n, longest, width], held)? });
        }
        let mut cards = vec![0.0f32; n * longest * 52];
        for (b, list) in turns.hands.iter().enumerate() {
            for (k, &h) in list.iter().enumerate() {
                let (c0, c1) = combo_cards()[h as usize];
                cards[(b * longest + k) * 52 + c0 as usize] = 1.0;
                cards[(b * longest + k) * 52 + c1 as usize] = 1.0;
            }
        }
        tables.push(tensor([n, longest, 52], cards)?);
        Ok(EncodedBoards { turns: turns.clone(), tables })
    }

    /// Answers full rows; every batch asks about the same `rows` boards in the same order.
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
        let everyone = vec![(0..NUM_COMBOS as u16).collect(); rows];
        let turns = TurnQuestions { boards, hands: everyone, places: NUM_COMBOS };
        let mut answers: Vec<OracleOutput> = Vec::with_capacity(batches.len());
        for batch in batches {
            let scalars: Vec<&[f32]> =
                batch.chunks_exact(TURN_CFV_INPUT_DIM).map(|row| &row[SCALARS_OFFSET..SCALARS_OFFSET + PASS_SCALARS]).collect();
            let ranges = batch.chunks_exact(TURN_CFV_INPUT_DIM).flat_map(|row| &row[..2 * NUM_COMBOS]).copied().collect();
            let (cfvs, ood) = self.run(&turns, 1, ranges, scalars.concat())?;
            answers.push(OracleOutput { cfvs, ood: Some(ood) });
        }
        Ok(answers)
    }

    pub fn answer(&self, turns: &TurnQuestions, leaves: &[LeafQuestion]) -> Result<Vec<OracleOutput>, String> {
        let (rows, count, width) = (turns.boards.len(), leaves.len(), 2 * turns.places);
        if turns.hands.len() != rows
            || turns.hands.iter().any(|h| h.len() > turns.places || h.iter().any(|&h| h as usize >= NUM_COMBOS))
            || leaves.iter().any(|l| l.ranges.len() != rows * width)
        {
            return Err("Invalid question for the two-part network".to_string());
        }
        if count == 0 || width == 0 {
            return Ok(Vec::new());
        }
        let mut ranges = Vec::with_capacity(rows * count * width);
        let mut scalars = Vec::with_capacity(rows * count * PASS_SCALARS);
        for r in 0..rows {
            for leaf in leaves {
                ranges.extend_from_slice(&leaf.ranges[r * width..(r + 1) * width]);
                scalars.extend_from_slice(&leaf.scalars);
            }
        }
        let (cfvs, ood) = self.run(turns, count, ranges, scalars)?;
        Ok((0..count)
            .map(|l| {
                OracleOutput {
                    cfvs: cfvs.chunks_exact(width).skip(l).step_by(count).flatten().copied().collect(),
                    ood: Some(ood[l..].iter().step_by(count).copied().collect()),
                }
            })
            .collect())
    }

    /// `[boards, leaves, 2 * places]` ranges to values of the same shape, and `[boards, leaves]` scores.
    fn run(&self, turns: &TurnQuestions, leaves: usize, ranges: Vec<f32>, scalars: Vec<f32>) -> Result<(Vec<f32>, Vec<f32>), String> {
        let mut slot = self.encoded.lock().map_err(|_| "Board table mutex poisoned".to_string())?;
        if slot.as_ref().is_none_or(|e| e.turns != *turns) {
            *slot = Some(self.encode(turns)?);
        }
        let Some(encoded) = slot.as_ref() else {
            return Err("Board tables missing after encoding".to_string());
        };
        let (rows, width) = (turns.boards.len(), 2 * turns.places);
        let mut session = self.pass.lock().map_err(|_| "ORT session mutex poisoned".to_string())?;
        let outputs = session
            .run(ort::inputs![
                "keys" => &encoded.tables[0],
                "readout" => &encoded.tables[1],
                "context" => &encoded.tables[2],
                "unblocked" => &encoded.tables[3],
                "cards" => &encoded.tables[4],
                "ranges" => tensor([rows, leaves, width], ranges)?,
                "scalars" => tensor([rows, leaves, PASS_SCALARS], scalars)?,
            ])
            .map_err(|e| format!("ORT inference error: {e}"))?;
        let read = |name: &str, want: usize| -> Result<Vec<f32>, String> {
            let (_, data) = outputs[name].try_extract_tensor::<f32>().map_err(|e| format!("Unexpected ORT output: {e}"))?;
            if data.len() != want {
                return Err(format!("`{name}` has {} values, expected {want}", data.len()));
            }
            Ok(data.to_vec())
        };
        Ok((read("cfvs", rows * leaves * width)?, read("ood", rows * leaves)?))
    }
}
