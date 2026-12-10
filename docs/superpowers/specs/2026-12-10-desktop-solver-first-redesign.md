# Riverline Desktop: Solver-First 6-Room Consolidation & Standalone Auto-Updater

**Date:** 2026-12-10  
**Status:** Proposed (awaiting user approval)  
**Branch:** `feat/tauri-desktop`

## 1. Intent & Why

Riverline now runs natively as a frameless Windows desktop app (Tauri v2 + native Rust `riverline-solver`), built for the author and a small group of poker friends. Two product gaps remain before handing it to friends as a daily tool:

1. **Navigation & Solver Visibility:** The bottom dock currently shows 8 equal rooms (`Home · Training · Strategy · Hand · Equity · Review · Nights · Learn`), creating decision fatigue on open, while our flagship Rust / Near-GTO Postflop Solver is buried as the 8th subtab inside `Strategy`.
2. **Standalone Distribution & Patching:** Running Riverline currently requires PowerShell (`git pull` + `npm run tauri:dev`) and a local Rust toolchain. Friends (and the author's laptop) need a single Windows installer (`Riverline-setup.exe`) that self-updates in one click whenever a new release is tagged.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **6-Room Dock with `Solver` as a Flagship Tab:** Consolidate the dock to `Home · Play · Solver · Hands · Nights · Learn`.
- **Solver-Forward Default & Advertising:** Opening `Solver` lands directly on the **Postflop Solver** (with a clear `Exact Native Rust` / `Near-GTO` status indicator) and exposes **Equity**, **Spot map**, **12-flop subset**, **Range walk**, **Plan builder**, **Leak map**, and **Tourney playbook** as peer subtabs in the same room.
- **Continuous Hand Loop:** `Hands` unifies **Record hand**, **Review**, and **Saved hands** in one sub-nav strip so logging and reviewing a hand feels like one workflow.
- **Clear Two-Door Home:** `Home` frames Riverline's two personalities side-by-side on the felt: **Play** (tactile drills, duels, toys) and **Solver** (near-GTO postflop & range study).
- **Zero-CLI Standalone Windows App + Auto-Updater:** Signed GitHub Releases NSIS installer (`Riverline_x.x.x_x64-setup.exe`) built via GitHub Actions + `tauri-plugin-updater` 1-click update pill in `TopBar`.
- **Keep Existing Deep Links & Tests Intact:** Internal routes (`equity`, `review`, `strategy`, `hand`, `training`, etc.) continue to work without breaking bookmarks, cross-room buttons, or existing Vitest suites.

### Non-Goals
- Rewriting the internal logic of `EquityRoom`, `ReviewRoom`, or `StrategyRoom`.
- Bundling multi-hundred-MB ONNX neural weights inside the `.exe` installer (weights stay in the separate downloadable/local Models folder so app patches stay ~15 MB).
- macOS or Linux CI builds in this pass (Windows x64 NSIS only for now).

### Anti-Goals
- Stripping out advanced analysis features (Equity runout matrix, Leak map, 12-flop subset, Review counterfactuals) to look minimal — every power feature stays 1 click away.
- Modal update nags on startup — update notifications must be a quiet, dismissible brass pill in `TopBar`.

## 3. Approaches Considered

| Approach | Summary | Tradeoff | Decision |
| --- | --- | --- | --- |
| **1. 6-Room Consolidation with `Solver` Flagship** | Dock shrinks from 8 → 6 (`Home · Play · Solver · Hands · Nights · Learn`). `Solver` leads with Postflop Solver + embeds `Equity` & Strategy tools in its sub-nav; `Hands` unifies Record + Review. | Moderate shell/nav wiring refactor, but eliminates tab overlap and puts Near-GTO Solver front-and-center. | **Selected** |
| **2. Promote `Solver` Only (Low-Churn)** | Pull Postflop Solver into its own dock tab while keeping `Strategy`, `Equity`, `Hand`, `Review` separate. | Fastest to ship, but leaves 8–9 overlapping analysis tabs and doesn't solve opening decision fatigue. | Rejected |
| **3. Top-Bar "Table / Lab" Mode Switcher** | Toggle the entire dock between 4 Table tabs and 4 Lab tabs. | Minimal dock, but hides half the app behind a mode switch when jumping from a hand/duel into the solver. | Rejected |

**Distribution Approach (Single Sensible Path):** GitHub Actions (`tauri-apps/tauri-action`) + `tauri-plugin-updater` + `tauri-plugin-process` backed by GitHub Releases (`latest.json`). Chosen over manual local builds or zip sharing because it costs $0, requires zero terminal or Rust on friends' machines, and delivers signed 1-click updates.

## 4. Detailed Design

### 4.1 Dock & Route Consolidation (Approach 1)
- **Dock items (`DOCK_ROOM_IDS` in `src/domain/shellState.ts`):**
  1. `home` — **Home**
  2. `training` — **Play** (i18n label updated from `Training` → `Play` in EN, matching natural RU/HE equivalents)
  3. `strategy` — **Solver** (i18n label updated from `Strategy` → `Solver`; default active section becomes `solver` instead of `spot_map`!)
  4. `hand` — **Hands** (unifies `Record hand` + `Review` + `Saved hands`)
  5. `nights` — **Nights**
  6. `learn` — **Learn**
- **Parent-pill mapping (`getDockRoomId(route)`):**
  - `equity` highlights the **`Solver`** dock pill and shares the `Solver` sub-nav bar (`Postflop solver · Equity · Spot map · 12-flop subset · Range walk · Plan builder · Leak map · Tourney playbook`).
  - `review` highlights the **`Hands`** dock pill and shares the `Hands` sub-nav bar (`Record hand · Review · Saved hands`).
- **Home Hero Split:**
  - Under the center table card fan on `Home`, place two balanced primary actions: **Play vs Solver** (brass primary) and **Open Solver** (emerald-brass secondary) so the user immediately sees both souls of the app on open.
- **Solver Hero Polish (Phase 1 quick win):**
  - Add a live engine badge in the Postflop Solver header (`Native Rust · Exact` on Desktop, `Web Worker` in Browser, and ready for `Near-GTO ONNX` when a model pack is loaded).

### 4.2 Standalone Windows Installer & 1-Click Auto-Updater
- **Rust / Tauri crates (`src-tauri/Cargo.toml`):**
  - Add `tauri-plugin-updater = "2"` and `tauri-plugin-process = "2"`.
  - Register both plugins in `src-tauri/src/lib.rs` and grant `updater:default` + `process:allow-restart` in `src-tauri/capabilities/default.json`.
  - Add `plugins.updater` config in `src-tauri/tauri.conf.json` with `pubkey` and endpoint `https://github.com/rrainv/Riverline/releases/latest/download/latest.json`, plus `bundle.createUpdaterArtifacts: true`.
- **Frontend Update Pill (`src/domain/desktop/desktopBridge.ts` + `TopBar.tsx`):**
  - On desktop startup (delayed ~4s so launch stays instant), invoke a lightweight Rust command `check_for_update` (or JS bridge call) that silently checks `latest.json`.
  - If an update is available, show a quiet brass pill in `TopBar`: `Update v0.2.1` → clicking downloads & installs with progress state, then restarts cleanly.
  - Also expose a manual **"Check for updates"** button inside `Settings → Data`.
- **GitHub Actions Release Pipeline (`.github/workflows/release.yml`):**
  - Triggered on `push: tags: ['v*']` or `workflow_dispatch`.
  - Runs on `windows-latest`, installs Node + Rust, runs `npm ci`, builds signed NSIS installer + updater bundle via `tauri-apps/tauri-action`, and uploads `Riverline_*_x64-setup.exe`, `.sig`, and `latest.json` to the GitHub Release.
  - Signing keypair generated once via `tauri signer generate`; public key committed in `tauri.conf.json`, private key stored in GitHub Repo Secrets (`TAURI_SIGNING_PRIVATE_KEY` + optional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`).

## 5. Constraints
- Must pass `npm run typecheck`, `npm run check:raw` (zero raw CSS values), `npm test`, and `npm run build`.
- Preserve all 7 themes and EN / RU / HE (RTL) layouts.
- Never delete local git branches.
- Browser/web mode must remain 100% functional with zero updater errors (all Tauri updater calls gated behind `isDesktop()`).

## 6. Left to the Builder
- Exact i18n wording for RU/HE translations of `Play` / `Solver` / `Hands` and the update pill.
- Exact Rust command wrapper shape for `check_for_update` / `install_update` so `desktopBridge.ts` stays zero-dependency on `@tauri-apps/*` npm packages.
