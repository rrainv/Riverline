# Riverline — Comprehensive External UI, UX, i18n & Codebase Health Audit Handoff

> **Purpose:** Give an independent outside auditor (with full browser control, screenshot inspection, and repository read access) everything needed to **exhaustively play-test every single reachable screen, sub-tab, modal, popover, theme, language, and interactive flow** in Riverline — plus audit codebase health — and return a **complete, uncapped, root-cause-grouped findings report** (dozens or hundreds of items welcome), plus expert UX/design recommendations and net-new product ideas.

---

## 0. Repo & Build Quickstart

- **Repository root:** `C:\Users\sjzns\Projects\riverline` (branch `main`, latest tag `v0.2.31` after Wave X).
- **Stack:** Preact + TypeScript + Vite 6 + CSS Modules + design tokens (`tokens/tokens.css`) + Tauri 2 desktop shell + Rust DCFR solver crate (`crates/riverline-solver/`).
- **Run locally for browser audit:**
  ```powershell
  npm run build
  npx vite preview --host 127.0.0.1 --port 4180 --strictPort
  ```
- **Automated gates (always record baseline output before diagnosing):**
  ```powershell
  npm run check:raw      # Raw hex/rgb/duration/bezier + undefined CSS var guard
  npm run check:copy     # Em/en dashes, forbidden jargon, RTL trap, untranslated options, literal RU "улица"
  npm run typecheck      # tsc --noEmit && tsc -p engine --noEmit
  npm test               # Vitest unit & integration suite
  node tools/stress-geometry.mjs
  ```
- **Important repo rules (do NOT violate):**
  - Never modify `tools/audit-layout.mjs`, `tools/audit-theme.mjs`, or disable guards in `tools/check-no-raw-values.mjs` / `tools/check-copy.mjs`.
  - Never delete local git branches.
  - Do NOT edit code unless explicitly asked to fix findings — default deliverable for this handoff is a thorough **audit report + structural fix plan**.

---

## 1. Mission & Scope (Read Carefully)

We have repeatedly caught bugs **one-by-one** when the real root causes were **systemic** (e.g., modals rendered inside a transformed stacking context; undefined CSS variables silently dropping `z-index` to `auto`; literal word-for-word Russian/Hebrew poker translations; `EquityRow` grid tracks overflowing under cards in longer languages; thin pancake bars wasting middle width).

Your job is **not** a rubber-stamp pass over 6 homepage screenshots. You must:
1. **Actually use Riverline like a real human player** across every single reachable route, sub-tab, drawer, modal, hover card, keyboard shortcut, and input flow. Take **tens to hundreds of screenshots** — **before AND after user inputs**, not just resting states.
2. **Hunt for systemic root causes first**, then list every individual instance you observe. If you find 250 genuine issues, report all 250 (grouped cleanly by root cause and severity). Do **not** summarize away violations to save space.
3. **Audit codebase health alongside visual QA:** CSS token integrity, z-index layering, duplicated layout patterns, i18n architecture, hardcoded user-facing strings, natural-language grammar quality, chunk/bundle warnings, and accessibility (keyboard focus, contrast, ARIA).
4. **Go beyond bug-hunting:** bring an **outside senior product designer's eye**. Suggest layout, motion, visual hierarchy, information-density, onboarding, and net-new feature/QOL ideas — grounded in established UX/UI craft (and industry poker-tool patterns from GTO Wizard, PokerTracker, Flopzilla, etc.), clearly separating **policy violations** from **expert suggestions** and **new ideas**.

---

## 2. Codified Riverline UI & Design Policies (P1–P18)

Every policy below comes directly from explicit user corrections and hard-won bugs across prior releases. Treat violations of **P1–P18** as **mandatory findings**.

| ID | Policy | What Violation Looks Like |
|---|---|---|
| **P1** | **Zero unneeded scrolling at `1920×1080` (and minimize on `1440×820`)** | Single-view screens (`Home`, `Play`, `Play vs Solver`, `Duel`, `Quick drill`, `Solver` pre-solve, `Playbook`, `ICM & MW`, `Equity`, `Review`, `Hand Recorder`, `Nights`, `Learn`, `Settings -> Appearance / Table / Teacher / Data`) with `1–3` lines or `10–90px` clipped behind the floating dock. Long reference pages (`Settings -> About`, solved 13×13 matrix) may scroll intentionally. |
| **P2** | **Zero geometry shift on input** | Clicking a card slot, opening a picker, switching a filter/tab, revealing a verdict, or hovering a term causes headings, tables, buttons, or sibling panels to jump/reflow. Every UI movement must be physically justified (or stay still). |
| **P3** | **Full-viewport portaled modals, dialogs & overlays** | Backdrop clipped inside `<main>` or failing to cover the entire viewport (`1920×1080`); modal/tour rendering **behind** the felt table, dock, or top bar (watch z-index tokens — `GuidedTour` shipped behind Home's felt table because `--z-modal` did not exist!). All modals/sheets/toasts/tours/hover-cards MUST portal to `document.body` and use `--z-dialog` / `--z-overlay` / `--z-toast`. |
| **P4** | **No pancake panels & no wasted voids** | Wide, short panels (`aspect >= 3.2:1`, height `< 115px`) holding 1 sentence, empty pre-action states (`"Hand action"` empty header, pre-action `"GTO Verdict & EV"`), or wide slim summary headers with a giant dead empty middle void (`Review .summaryBar`). Fill them with genuine high-signal telemetry, split them, or collapse them into purposeful compact strips. |
| **P5** | **Curved-edge & corner breathing room** | Text or metrics (`ИТОГ -100,0 bb`) crowding or clipping against rounded panel corners (`border-radius`) or narrow `FactTile` borders (e.g., `14.0 bb` wrapping `bb` onto a second line). Match `padding-inline` comfortably to `border-radius`, and keep numeric readouts `white-space: nowrap`. |
| **P6** | **Calm typographic hierarchy (stop bolding everything)** | Pages where nearly every label, badge, chip, and sentence is bold/uppercase, competing equally for attention. Reserve bold/accent for the primary hero figure or CTA; keep secondary chips, labels, and hints calm (`--fw-regular` / `--fw-medium`, `--text2`). |
| **P7** | **Pervasive multi-tab `<PokerTerm>` / `SmartHoverCard` coverage** | Heavy poker jargon (`OOP`, `IP`, `SPR`, `MDF`, `EQR`, `ICM`, `NashConv`, `Node-Lock`, `Counterfactual Range`, `GTO Mix`, `DCFR`, `Pot Odds`, `Implied Odds`, `Board Texture`, `Nut Advantage`, `Blockers`, `Range Advantage`) left unexplained without an inline 3-tab hover card (`Meaning`, `Math & confidence`, `At the table`). Hover cards must stay viewport-clamped and never clip. |
| **P8** | **Beginner-friendly acting-order labels** | Showing bare cryptic `OOP` / `IP` to users instead of clear labels like `First (OOP)` / `Last (IP)` (or localized equivalents) wrapped in `<PokerTerm term="position_oop_ip">`. Check seat tags, range labels, presets, EV tiles, teacher copy, and ICM outputs. |
| **P9** | **Authentic native EN / RU / HE poker lingo (NEVER literal machine translation)** | Literal translations that real poker players never say — e.g. Russian **`улица`** instead of properly declined **`стрит`** (`стрита / стрите / стриты / стритам / стритов`), or robotic noun-chain hand stories (`Вы рейз 2.5 bb` instead of `Вы сделали рейз 2.5 bb`, `BB олл-ин` instead of `BB пошёл в олл-ин`). Audit **Hebrew** and **Russian** deeply for grammar, gender/case agreement, unnatural phrasing, and leftover untranslated English! |
| **P10** | **Strict RTL & BiDi isolation** | Hebrew (`?lang=he`) flipping poker notation (`3-bet Polar` → `bet Polar-3`, `A♥ K♥`, `BTN vs BB`, `Q♥ 7♣ 2♥`, `2.5 bb`, `100%`), misaligned center pills (`inset-inline-start: 50%` instead of `left: 50%`), or mirrored cards/matrices. Poker notation, cards, board strings, and numeric tokens must be isolated LTR (`<PokerNotation>` / `dir="ltr"` / `bidiLtr`). |
| **P11** | **Responsive PC ↔ Laptop parity (`1920×1080` & `1440×820`)** | Hardcoded `max-block-size` or pixel widths that look tiny on 1080p or overflow on 1440×820 laptops. Typography and workspace widths must scale fluidly via `clamp()` and breakpoints. |
| **P12** | **Honest trust badges & contextual edge cases** | Missing/misleading trust tier (`Exact`, `Verified`, `Estimated`, `Unavailable`), showing `SPR —` preflop in Hand Recorder, showing an over-confident `Exact` label when sampled, or mixing unknown cards with assumed ranges without disclosure. |
| **P13** | **Natural, situation-aware Teacher / Coach copy** | Generic robotic advice on trivial spots (e.g., lecturing to "check equity against any two later" after folding garbage preflop HU), mid-sentence typing cut-offs on settled verdicts, or shouty ALL-CAPS tip banners. Coach copy must match street, pot size, action, and hand strength. |
| **P14** | **Custom arrow-free scrollbars everywhere** | Default OS grey scrollbar with up/down arrows appearing anywhere (including WebView2/Chromium 121+, where setting `scrollbar-width` suppresses `::-webkit-scrollbar` unless gated inside `@supports not selector(::-webkit-scrollbar)`). |
| **P15** | **Subtle vignette & full-viewport dark/light balance** | Harsh black corners on dark themes, broken contrast on `Daylight` / `Paper` / `Contrast`, or `theme` pickers lacking color swatches & explicit `Dark` / `Light` labels. |
| **P16** | **Explained visuals, charts & accurate legends** | Any heat matrix, bar chart, volatility curve, sparkline, or runout grid missing a legend, axis explanation, or hover tooltip — OR a legend that omits a color actually rendered on the chart. |
| **P17** | **Spam-proof & smooth motion design** | Errors or glitches under rapid room switching (`1–6`), rapid card clicks + `Escape`, `Ctrl+Z` / `Ctrl+Shift+Z`, dragging popups (`Inline equity`), or hover-card thrash. Zero `console.error`, zero `pageerror`, zero gratuitous bounce. Check tab-switch flash over the dock. |
| **P18** | **Zero raw CSS values, zero undefined tokens, zero em/en dashes** | Raw hex/rgb/ms/cubic-bezier outside `tokens/tokens.css`, `var(--nonexistent)` silently failing in CSS (breaks `z-index`, `border-radius`, `background`, `color`), or `—`/`–` in user-facing EN/RU/HE copy. |

---

## 3. Exhaustive Multi-Dimensional Test Matrix

Run through **every combination below**. Do not stop at default `Midnight` + `EN` + `1920×1080`!

### A. First-Run & Onboarding Flow (Test in a fresh incognito/cleared-localStorage context!)
- `WelcomeModal`:
  - Language buttons with inline SVG flags (`EN`, `RU`, `HE`) — test switching **live inside the modal** and inspect RTL flip!
  - Theme tiles (`Midnight` Dark, `Slate` Dark, `Daylight` Light, `Paper` Light) — verify swatches reflect true theme colors and Dark/Light labels are crystal clear.
  - `"Want your own colours? Create a custom theme"` button — verify it lands directly on `Settings -> Appearance` with custom palette expanded.
  - Test **Skip**, **Jump straight in** for each of the 3 goal cards (`Play & improve`, `Solver & equity`, `Home game nights`), and **Start full walkthrough**.
- `GuidedTour` (all 6 chapters: `1 Home`, `2 Equity`, `3 Play`, `4 Solver`, `5 Review`, `6 Nights`):
  - Verify backdrop covers full viewport AND card sits cleanly **above** felt table, cards, bubbles, top bar, and floating dock on **every** chapter!
  - Test `Next chapter`, `Back`, dot buttons, `ArrowRight`/`ArrowLeft`, `Skip tour`, `Escape`, and `Finish & start` on chapter 6.
  - Switch language to `RU` and `HE` mid-tour and inspect copy, grammar, RTL alignment, and dot ordering.

### B. Every Reachable Room, Sub-Tab & Interactive State
Capture **BEFORE** and **AFTER** screenshots for each flow:
1. **Home (`1`):**
   - Initial resting state (empty vs populated data).
   - Daily Spot: click an action (`Check` / `Bet 33%` / `Bet 75%`) → check verdict panel, coach strip, scrolling.
   - Hover leak map / Studio mode cards / click table to deal a live hand.
2. **Play (`2`):**
   - `Play hub` (check for pancake cards, dead space, launch buttons).
   - `Play vs Solver`: both `5-Hand Rapid` and `Full Hand (Flop -> River)` modes; open `Setup`; act through streets; check pre-action Spot Brief AND post-action Verdict & EV mix; rewind & try another line.
   - `Heads-up duel`: pre-start screen → click `Start Heads-up Duel` → preflop Fold with weak hand (inspect Duel Coach copy!) → play a full hand to showdown → open `Read the table` → open `Equity (E)` popup → **drag the popup** across the screen and resize/close!
   - `Quick drill`: answer multiple questions (correct & wrong), check explanations, filters, streaks.
   - `Pokerdle` / `Boss Rush` / `Leak Lab` / `Limp Lab` / `Range Paint Trainer` / `Friend Gauntlet` (RLG1) / `6-Max Bot Orbit` / `Pad` — open EVERY reachable mode from `Play hub` or subnav!
3. **Solver (`3`):**
   - `Postflop solver`: pre-solve state, hover `<PokerTerm>` terms, open `Options` (rake, dead cards picker, tree depth), click `Share` & `Load` (`RL1:` code), switch `Flop` / `Turn` / `River` + templates + `Lean` / `Standard` / `Rich`, click **`Solve spot`** (check 13×13 matrix, hover cells for X-Ray, right-click cell context menu, click `Quiz me (5 hands)`, `Node Lock & Exploit`, `Play this spot`, `PNG`).
   - Open **`Model Library`** modal (`All` / `Official` / `Local` / `Community`, verify full-viewport backdrop & card rendering).
   - `Playbook`: all 4 textures (`Dry`, `Wet`, `Paired`, `Monotone`), click `Test my strategy` (node-lock audit), inspect Push/Fold reference.
   - `ICM & MW`: pre-solve & click `Solve Exact ICM`, adjust steppers, inspect Multiway Fixed-Response calculator.
   - `Spot map` & **`More tools` dropdown** (open EVERY tool: `Range Walk`, `Commitment`, `Multiway Postflop`, `Push/Fold ICM`, `Blocker`, etc. — verify restored CSS tokens on `MultiwayPostflopView` and `PushFoldIcmView`!).
4. **Equity (`/equity`):**
   - Click card slot (measure heading `top`/`left` drift before, during, after!).
   - Add 3rd/4th villain, edit custom range via 13×13 matrix, add dead card, step `Flop -> Turn -> River -> Clear River` (verify Turn card is preserved!), press `Ctrl+Z` / `Ctrl+Shift+Z`, switch ALL right-column tabs (`Runouts`, `Pot Price & EV`, `Outs`, `Hand Odds`), expand/collapse rows.
5. **Review (`4`):**
   - `Hand review`: inspect `.summaryBar` left/middle/right balance and right-edge spacing at `1920×1080` and `1440×820`; switch `Decision 1 / 2 / 3`; toggle `Showed hand` / `Tight` / `Standard` / `Loose` + presets; switch `Verdict & EV` / `What if & Share` / `Notes`; step `Back` / `Next`; click `Opponent's eye`, `Recorded action line`, `Equity (E)`, `Retry spot`; click `Check GTO` (inline solve on turn/river!).
   - `Record hand`: verify NO `SPR —` preflop; log Raise → Call → Flop (confirm real SPR appears on flop); test `Tap table` AND `Typed shorthand` (plus invalid shorthand error state); test `Save & Review`.
   - `Saved library`: filter by street, search notes, open/delete/import hand.
   - `My play`: inspect stats, charts, legends, empty/populated states.
6. **Nights (`5`):**
   - Empty state → click `New night` (verify full-viewport backdrop, create a night with stakes/blinds).
   - Active night: `Ledger` (add players, buy-in, rebuy, cash-out, balance gate), `Hands` (quick hand logger), `Settle` (minimum-transfer settlement & morning-after receipt), `Past nights`, **Blinds Clock TV mode** + **Phone QR companion**.
7. **Learn (`6`):**
   - Open EVERY tab/lesson/glossary view, verify hover terms, search/filter, cross-links to Equity/Training.
8. **Settings:**
   - Open ALL 8 tabs: `Appearance` (verify custom palette contrast warning, card faces/backs, 2/4-color deck, typography/shape disclosure), `Game rules`, `Table & motion` (typing speed preview, sound toggle), `Teacher` (blunt/gentle voice, depth), `Language` (switch EN/RU/HE!), `Shortcuts`, `Data` (export/import/backups), `About & legal` (diagnostics/flight recorder, licences, solver capabilities).
9. **Global UI:**
   - **`Ctrl+K` Command Palette** (test EN, RU, and HE spot queries like `"AK vs QQ on Qh7c2h"`!).
   - **Global `Ctrl+V` Smart Paste** toast.
   - **Focus mode** toggle.
   - **Floating dock** tab-switch transitions (watch closely for 1-frame flash/overlap!).
   - **Profile button** (top-right).
   - **Pad** sub-tab (present across rooms).

### C. Cross-Cutting Matrix
- **Viewports:** `1920×1080` (PC desktop) **and** `1440×820` (laptop) — plus narrow split-screen (`1024×768`) spot-check.
- **Languages:** `EN`, **`RU`** (check **every** room for unnatural poker translations, case/gender mistakes, untranslated English, clipping, and overflow!), **`HE`** (check RTL alignment, BiDi flips on cards/ranges/numbers/percentages, clipped labels, and natural Hebrew poker lingo like `ריינג׳`, `אקוויטי`, `קופה`, `רחוב` / `סטריט`).
- **Themes:** Test at least `Midnight`, `Felt`, `Slate`, **`Daylight`** (light!), **`Paper`** (light!), and **`Contrast`** (high-contrast!). Check WCAG AA contrast (`>= 4.5:1`), invisible borders, washed-out brass/accent text on light themes, and card-back/felt clashes.
- **Other settings:** `4-colour deck` on/off, `Reduced motion`, `Custom palette` with bad contrast (verify warning banner fires).

---

## 4. Codebase Health Audit Checklist

Inspect the source code directly and report structural issues:
1. **CSS & Tokens:** Any remaining undefined `var(--*)` (even with fallbacks masking typos), duplicate component CSS blocks across rooms, hardcoded pixel breakpoints, `z-index` values bypassing `--z-*`, `!important` hacks, or `:global([class*="..."])` brittle selectors (note: we used a few in `ReviewRoom.module.css` & `TrainingRoom.module.css` — evaluate whether kit props like `density`/`compact` should replace them!).
2. **i18n & Narrative Architecture:**
   - Audit `src/i18n/locales/en.ts`, `ru.ts`, `he.ts` for key parity, missing translations, stale keys, and literal translations (`loc()` inline strings scattered in `.tsx` instead of catalogue keys!).
   - Audit `engine/narrative/realizer.ts` for Hebrew/Russian conjugation, pluralization, gender agreement, and natural poker idiom.
   - Audit raw `OOP`/`IP` occurrences across `src/ui/` and `src/i18n/`.
   - Expand `tools/check-copy.mjs` ideas (what new automated guards would prevent whole classes of recurring i18n bugs?).
3. **Component & Layout Reuse:** Look for duplicated modal/card/header/empty-state implementations that ignore shared kit components (`Panel`, `Overlay`, `FactTile`, `TeacherCallout`, `PokerTerm`, `PokerNotation`).
4. **Performance & Bundle Health:** Review `vite build` output (currently flags circular chunk `domain-core -> ui-kit -> domain-core`), heavy eager imports, missing `content-visibility` on long lists, unnecessary re-renders, and worker/cache lifecycle.
5. **Accessibility & Keyboard UX:** Focus traps inside dialogs, `Escape` stacking when nested popovers open, screen-reader labels on icon-only buttons, keyboard navigation in grids/tours, `prefers-reduced-motion` coverage.
6. **Rust Solver / Desktop Wiring Sanity (read-only note):** Flag anything obvious in `src-tauri/` or `crates/riverline-solver/` that impacts UX (e.g., error states, model loading copy, trust-badge honesty).

---

## 5. Required Deliverable Format

Produce a single structured markdown report (e.g. `docs/AUDIT_REPORT_EXTERNAL_YYYY-MM-DD.md`) containing:

1. **Executive Summary** — Overall health score by dimension (Visual Craft, Layout/Scroll, Onboarding, EN/RU/HE i18n & BiDi, Themes/Contrast, Interactivity/Stability, Codebase Health) + top 5 highest-leverage systemic fixes.
2. **Systemic Root Causes** — Group recurring defects by shared cause (not just symptoms), e.g., *"Root Cause S1: `:global()` overrides on kit internals break across languages"*, with list of affected files/lines and recommended architectural fix.
3. **Full Uncapped Findings Log (P0 → P3)** — Every single issue found (no cap!):
   - `ID` | `Severity (P0 Blocker / P1 Major / P2 Polish / P3 Nit)` | `Policy (P1–P18 or UX)` | `Room / State / Lang / Theme / Viewport` | `Screenshot path` | `File:line (if known)` | `What's wrong` | `Concrete fix`
4. **Expert Design & UX Suggestions (Outside View)** — Modern design critiques informed by best practices (visual hierarchy, spatial rhythm, color harmony, micro-interactions, motion choreography, poker-tool workflow ergonomics).
5. **Net-New Feature & QOL Ideas** — Practical additions that would make Riverline genuinely cooler, clearer, smoother, and more fun for both beginners and serious regs.
6. **Screenshot Inventory** — Total screenshots captured, directories, and coverage checklist confirming every room/tab/theme/language row in Section 3 was actually visited and interacted with.
