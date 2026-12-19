# Solver audit addendum: further weaknesses and vulnerabilities (2026-12-12)

Companion to `SOLVER_SECOND_OPINION_AUDIT.md` (already sent; left unchanged). This addendum comes from reading code I had not covered: `src-tauri/src/*`, `tools/export_turn_onnx.py`, `tools/pack_model.py`, the model in `train_turn_mlp.py`, `turn.rs`, `flop.rs`, and the decision docs.

Basis tags: **[code]** read from source, **[unverified]** inference or estimate that needs a run or a check, **[judgement]** my assessment. Nothing below was executed. Severity is my ranking by consequence, not by effort.

## Critical

**C1. A panic or malformed request kills the whole app [code].**
- Both release profiles set `panic = "abort"` (`crates/riverline-solver/Cargo.toml`, `src-tauri/Cargo.toml`). With abort, a panic inside `spawn_blocking` no longer returns an error to the UI; it terminates the process.
- IPC commands accept raw vectors with no validation: `card0`/`card1`/`oop_prior`/`ip_prior` lengths, `action_next` indices, node counts (`solver_commands.rs`, `FlopNeuralSolverCore::new`). An index out of bounds, a length mismatch or a solver bug takes down the app, including any unsaved study data.
- Fix: validate request shapes at the command boundary and return `Err`; drop `panic = "abort"` for the desktop crate or wrap solves in `catch_unwind`.

**C2. The turn-solve cache can return the wrong solution [code].**
- `hash_turn_request` (`solver_commands.rs:93-111`) hashes only `turn_nodes.len()` and, per river branch, the weight and the card count. It does not hash node investments, `action_next`, bet sizes, or the river templates.
- Two requests with the same pot, ranges and iteration count but a different bet tree of equal node count (for example 33% versus 50% bet) produce the same key, so the LRU returns the previous strategy. This is silent and would be presented as the answer for the new tree.
- Also a 64-bit `DefaultHasher` is the only identity check; no equality comparison backs it.
- The river hash is more thorough but omits `terminal_reason`.

**C3. The neural flop path has none of the safety the plan relies on [code].**
- The plan's trust story is "fast solve is reliable because OOD detection falls back to Deep Solve". The Mahalanobis OOD detector exists only in `train_turn_mlp.py`. The ONNX export calls the model with `return_embedding=False` and outputs only `cfvs`, so the embedding the detector needs is not available at runtime. A search of the repository found no Rust or TypeScript implementation of it.
- `solve_flop_neural_native` returns only the root average strategy: no exploitability, no convergence measure, no OOD score, no cancellation (the shared cancel flag is not read on this path). The UI cannot honestly assign an "Estimated" badge with a measurement, which `AGENTS.md` section 4 requires.

**C4. The desktop neural path has never run with a real model [code, tract behavior unverified].**
- `TractTurnOracle::from_onnx_bytes` pins the input fact to `[1, 2711]` (`onnx_slot.rs:98`), but `eval_turn_batch` is called by the flop solver with 49 rows. A fixed-batch tract plan rejects other shapes, so a real flop solve should fail at the first oracle call.
- The only flop test uses `UniformZeroSumOracle`, a constant 0.5. The only `onnx_slot` test checks encrypt/decrypt. So no test exercises tract on the real model, batch 49, or INT8.
- Net effect: the shipped command path and the measured model have never met in a test.

## High

**H1. Rake conflicts with the model's hard zero-sum layer [code].**
- `TurnCfvMlp.forward` subtracts `drift = (oop_ev + ip_ev - 1.0) / 2`, hard-coding "sum of EVs = pot". With rake the sum is below the pot. The model trained at `rake = 0` (datagen comment says so explicitly).
- The plan adds `rake_pct`/`rake_cap` as input scalars to serve cash and MTT with one oracle. The projection layer will fight those inputs. Meanwhile, `flop.rs` already feeds nonzero rake scalars (`s3`, `s4`) to the current model, values it never saw in training.
- Fix before v2 data: make the projection target `1 - rake_fraction`, or drop rake from the oracle and handle it outside.

**H2. The zero-sum projection weights look inconsistent with the label definition [unverified; needs a numeric check].**
- Labels are per-hand EVs conditioned on valid opponent mass (`turn.rs:1314-1369` computes `valid_opp` per hand). The exact identity weights hands by `reach_i * valid_opp_i / joint_mass`, but the model's projection uses `reach_i / sum(reach)`. Under heavy blockers (paired boards, concentrated ranges) these differ, so the "exact" projection applies a small systematic correction that is not the true constraint.
- Check by computing, on a few shard records, how far the label EVs are from satisfying the projection's own constraint.

**H3. Training coverage versus what the flop solver will ask for [code].**
- Datagen samples pot 4-40bb and SPR 0.35-10 (`datagen.rs:252-255`). Flop leaves can have turn pots well above that after a bet and call, and SPR above 10 in deep-stack single-raised pots. The solver passes whatever it computes with no clamp or flag.
- The plan widens SPR to 25 but still has no mechanism to detect a leaf outside the trained box (see C3).

**H4. Model key custody is undefined, so the "encryption" protects little [code, judgement].**
- The key reaches the loader from the UI (`load_turn_model_native(path, hex_key)`; `desktopBridge.ts:166`) or the `RIVERLINE_MODEL_KEY` environment variable. No embedded key or key-derivation scheme exists in the repository.
- Any scheme where the decryption key ships on the user's machine only obscures the weights; anyone who can run the app can recover them. If the goal is licensing, this does not meet it; if the goal is integrity, GCM already gives that.
- The `.rlm` format has no metadata: no abstraction id, feature-layout version, trained SPR/pot range, training spot count or validation score. The loader checks only tensor shapes, so a model trained on `golden_v2` could silently run inside a `golden_v1` flop tree.

**H5. Correctness gates mostly live outside `cargo test` [code].**
- Rust unit tests: `eval.rs` 1, `flop.rs` 1 (mock oracle), `turn.rs` 1, `onnx_slot.rs` 1, `river.rs` 0, `runouts.rs` 0, all Tauri command files 0. River and turn correctness is checked by the JS/Python cross-check and golden tools instead.
- Datagen has no test for determinism, record layout, or header/record-count consistency. I did not inspect `ci.yml`, so I cannot say which of these run in CI.

**H6. Conflict with the project's own governance [code, docs].**
- `AGENTS.md` section 3 and 13: "one authority per concept" and "a second engine for anything" is a hard no. The repository now has at least three solving stacks: the TS/WASM engine with a 7.6 KB leaf net (`cfv-leaf-v1.bin`, 3.3% pot), the native Rust solver with the ONNX turn oracle, and Python reference scripts. The plan adds a fourth artifact set (three SPR specialists, `ort`).
- `AGENTS.md` section 6 requires owner confirmation for a new dependency (`ort`) and for cloud spend (section 12). `AMD-3` permits a local `.onnx` model only if badged "Estimated" and logged in provenance.

## Medium

**M1. One global cancel flag shared by all solves [code].** `cancel_flag` is reset to `false` at the start of every river and turn solve and set by any cancel call. Starting solve B clears a pending cancel of solve A; cancelling cancels whichever is running. The flop neural command never reads it.

**M2. Cache memory is bounded by entry count, not bytes [code; size unverified].** Each LRU entry holds an `Arc<TurnSolverCore>` with per-river-branch regret tables (46 branches times tree nodes times 1128 combos in f64). Eight entries of that could be large, and larger with a 3-sizing tree. Measure one core's footprint.

**M3. Datagen is fragile for rented nodes [code, partly unverified].**
- The header declares the full spot count first, with no resume and no per-shard manifest.
- Peak memory per thread is not stated anywhere. A 128-vCPU surplus node often has only 2-4 GB per vCPU; if each in-flight spot needs hundreds of MB, threads equal to vCPUs could exhaust RAM or force a lower thread count.
- vCPUs are usually hyperthreads. Linear scaling from 14 threads to 128 vCPUs is not guaranteed.

**M4. No provenance or logistics for the cloud outputs [code, judgement].**
- `data/` and `models/` are gitignored. Nothing ties a model to its shards, seeds, iteration count, range mix, validation score or exporter version.
- 1M spots is about 21 GB of raw shards (21,244 bytes each). Rental nodes are ephemeral; the plan has no upload, retention or integrity-check step.

**M5. Export validation is thin [code].** The ONNX parity check runs one dummy input on the FP32 graph. The INT8 export step applies `quantize_dynamic` with no accuracy comparison against FP32 on real spots, and `dynamo=False` uses the legacy exporter.

**M6. WebView and IPC surface [code, judgement].** The CSP allows `script-src 'unsafe-inline'`, the capability file grants `fs:default`, and the model-load command accepts an arbitrary file path and key from the webview. For an offline app this is low practical risk, but imported hand histories and user text rendered into the DOM are the usual XSS entry, and an injected script could drive these commands.

**M7. Third-party hosts [judgement].** Do not place the model key, release signing key or any account token on rented datagen nodes; the datagen binary needs none.

## Planning weaknesses

- **Tree choice is decoupled from runtime cost.** The plan picks the richer `golden_v2` tree for data volume reasons, but a bigger tree means more leaves per flop solve, so each fast solve costs more oracle calls. Choose the tree from the latency budget first.
- **Sequencing risk.** The plan spends cash on datagen before fixing the flop loop, the rake layer (H1), the metadata format (H4) and the OOD path (C3). Any of these can invalidate or devalue the generated shards.
- **No success metric.** "95% GTO", "99% preflop" and "trustworthy fast solve" are undefined (also in the main audit).
- **No rollback or A/B path for models.** Three specialists times a versioned `.rlm` with no manifest means a bad model cannot be identified or pinned by what it was trained on.
- **Preflop translation error is unquantified.** Off-grid raise sizes rely on sizing translation; its error against a solved off-grid tree is never measured in the plan.

## Suggested order for fixes (cheap and independent of cloud spend)

1. C1: validate IPC requests; remove abort-on-panic for the desktop crate.
2. C2: hash the full tree (nodes, terminal reasons, branch contents) or compare requests for equality.
3. C4 and H5: add a real-model batch-49 test for the oracle; decide on the runtime (hand-written MLP versus `ort`).
4. H1: settle the rake treatment before generating any v2 data.
5. H4 and M4: add a model manifest (abstraction id, feature layout version, ranges, seeds, spot count, validation score) to the `.rlm` header.
6. C3: export the penultimate embedding or the OOD score from the runtime path, and return exploitability or an OOD flag from the flop command.
