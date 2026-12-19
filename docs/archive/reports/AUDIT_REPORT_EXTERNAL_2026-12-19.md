# Riverline External Audit Report (2026-12-19, v0.2.31, `main` @ b6acb96)

Auditor scope: handoff `docs/EXTERNAL_UI_AUDIT_HANDOFF.md`. No product code was changed.
Screenshots and raw measurements: `.audit-tmp/screens/` (290 PNG + `sweep.json`) and `.audit-tmp/flows/` (interactive flows + `flows.log`, `flows2.log`). Scripts: `.audit-tmp/sweep.mjs`, `.audit-tmp/flows.mjs`, `.audit-tmp/flows2.mjs` (untracked; delete or move as you prefer).

## 0. Baseline gates (run before diagnosis)

| Command | Result |
|---|---|
| `npm run check:raw` | `check-no-raw-values: ok` |
| `npm run check:copy` | `check-copy: ok` |
| `npm run typecheck` | exit 0 |
| `npm test` | 104 files, 373 tests passed |
| `node tools/stress-geometry.mjs` | 0 console errors, 0 geometry drift on Equity card click, hover card in viewport |
| `npm run build` | built; warning `Circular chunk: domain-core -> ui-kit -> domain-core` |
| `npm run audit:layout` / `audit:theme` / `golden` | not run (out of handoff baseline list; sweep below used instead) |

Every gate passes, yet the sweep below found several real defects. The gates' blind spots are a finding in their own right (S1, S6).

---

## 1. Executive summary

| Dimension | Score /10 | One-line reason |
|---|---|---|
| Visual craft | 7 | Calm, premium identity holds; dead-space voids and bold overuse weaken hierarchy |
| Layout / scroll (P1, P4, P11) | 4 | 12 states scroll at 1920×1080, 41 at 1440×820; many empty pancake/void panels |
| Onboarding | 7.5 | Welcome and tour stack correctly over everything; RTL arrow keys and jargon remain |
| EN/RU/HE i18n and BiDi | 4.5 | Catalogue parity is perfect, but 826 inline `loc()` strings bypass every guard |
| Themes / contrast | 7 | Dark themes solid; Daylight felt label nearly invisible; several themes not visually inspected |
| Interactivity / stability | 8 | 0 console errors across 290 states, room-spam, tour, palette; one dropped keystroke race |
| Codebase health | 6 | Clean gates, but two i18n systems, duplicated nav definitions, undefined/dead tokens |

**Top 5 highest-leverage fixes**
1. **Retire inline `loc()` (S1).** Move the 826 inline strings into catalogue keys with plural rules, then extend `check-copy` to scan `.tsx`/`domain/` string literals. This fixes dashes, robotic plurals, English-only solver text, untranslated buttons and mixed `bb`/`бб` in one sweep.
2. **One height budget for rooms (S2).** Use a shared room layout bounded by `100dvh − top bar − dock`, with density steps per height breakpoint. This targets 41 overflowing states at 1440×820 and the dock covering content.
3. **Honest empty states (S3).** Panels collapse or fill when they have nothing to say: Hand action, Rebuy, Solver Engine, Leak map, "What this plan opens".
4. **Fix the three correctness bugs now:** a settled night says "Not ready to settle: ₪0" (F-001); Blinds Clock / Phone QR is unreachable (F-002); the QR has no background on dark themes (F-003).
5. **Narrative grammar model (S5).** Use person and gender-aware verb tables plus "raise to" semantics in `realizeHandStory`. Hebrew hero lines are currently ungrammatical.

---

## 2. Systemic root causes

### S1. Two i18n systems; guards only see one
- Catalogue `t()` has perfect key parity (2,360 keys × 3; none missing, none duplicated) and `Intl.PluralRules` support (`src/i18n/index.ts:52`).
- A second system, inline `loc(en, ru, he)`, has **826 call sites**. The largest are `PostflopSolverView.tsx` (92), `LearnPathView.tsx` (67), `HandRoom.tsx` (57), `ReviewRoom.tsx` (44) and `HomeRoom.tsx` (36). Hardcoded English template literals sit alongside them, e.g. `PostflopSolverView.tsx:1627`, `EquityRoom.tsx:580`, `HandRoom.tsx:905`, `GauntletView.tsx:99`.
- `tools/check-copy.mjs` scans only the 3 catalogues, `realizer.ts`, `ExplanationCard.tsx` and the glossary, so nothing else is checked. As a result:
  - 43 em/en dashes ship in `.tsx`/`domain` copy (Nights debrief, Learn takeaways, `gtoConcepts.ts`).
  - Hand-rolled plurals appear (`transfer${s}`, `перевод(а)`, `1 ידיים`).
  - Some text is English-only in RU/HE.
- **Fix:** add an ESLint rule or `check-copy` pass that forbids new `loc(` and string literals in JSX. Migrate file by file, starting with the largest. Run the dash, jargon and Latin-word checks over every `.tsx`, `.ts` under `src/domain`, and `engine/narrative`.

### S2. No viewport height budget
- Rooms lay out for about 1080px of height and spill past it. `<main>` scrolls, and its tail sits under the floating dock.
- 1920×1080: 12 EN states scroll, excluding intentional ones (Settings About, glossary, palette list).
- 1440×820: 41 states scroll, by 45 to 1,545px.
- **Fix:** add one `RoomFrame` kit layout with `block-size: calc(100dvh - var(--topbar-h) - var(--dock-h))`, internal scroll only in designated list regions, and `@container` density steps. Main also needs `padding-block-end` equal to the dock height, so the last row is never hidden.

### S3. Empty and pre-action panels keep full size (P4)
- Examples: duel "Hand action" (empty header at 1410,190), Nights "Rebuy · Buy-ins and entries" (one sentence over a 600px void), Home "Solver engine" card (300px for two chips), Home Leak map placeholder, Plan builder "What this plan opens" (a lone `—` glyph), Home hero void under the felt.
- **Fix:** give `Panel` a `collapsed`/`hug` mode and let rooms supply real telemetry instead of placeholders. Ban empty headers in review.

### S4. Seat-role labels are built ad hoc
- Raw `OOP`/`IP` strings are assembled in UI code: `PostflopSolverView.tsx:426,462,498-500,1131,1379,1388,1622-1628,1693,1997,2021,2112`.
- The solver's "First (OOP)" exists only as inline `loc()` repeated 8×.
- **Fix:** add one `seatRoleLabel(player, {short})` formatter in `src/i18n` and require `<PokerTerm term="position_oop_ip">` around it.

### S5. Narrative realizer has no grammatical person, gender or amount semantics
- `engine/narrative/realizer.ts:253-298`:
  - Hebrew pairs "אתה" with third-person verbs (`קיפל`, `השווה`, `העלה`): "you he-raised". `isHero` is ignored in HE.
  - English capitalises "You" mid-sentence after a comma.
  - "in BTN" should be "on the BTN".
  - Amounts mix "raise to" and "raise by". The story says "raised 2.5 bb" while Decision 1 says "Raise 3 bb", which is a P12 honesty issue.
- **Fix:** add a verb table keyed by `{locale, person, gender, action}`, an explicit `to`/`by` amount mode, and golden-sentence tests per locale.

### S6. Token drift the raw-values guard cannot see
- Undefined custom properties:
  - `--card-face` (`QrCodeSvg.tsx:228`) has no fallback; the real token is `--cardface`.
  - `--surface2` (`AskTeacherMenu.module.css:18`) and `--bevel-hi` (Chip, SmartHoverCard, ShortcutSheet, HandRoom) survive only through their fallbacks.
- Dead variables that are read but never set: `--row-idx` (`EquityRow.module.css:14`, `TrainingRoom.module.css:338`) and `--home-step` (`HomeRoom.module.css:439`). Those stagger animations never stagger.
- Parallel attributes: `data-deck-colors='four'` (set in `appearance.ts:519`) versus `data-four-color='true'` (read in `ReviewRoom.module.css:468-473`, never set). Review mini-cards ignore the 4-colour deck setting.
- **Fix:** extend `check-no-raw-values` to (a) TSX inline-style strings, (b) `var(--x, fallback)` where `--x` is undefined, and (c) `var()` reads with no writer anywhere.

### S7. Navigation defined in two places
- The Nights tabs exist both in `App.tsx:687-720` (rail: ledger, hands, settle, past) and in `NightsRoom.tsx:233-239` (segmented: + **clock**).
- App always passes `hideTabStrip` (`App.tsx:1271`), so Clock is orphaned (F-002).
- **Fix:** each room exports one `tabs` array that both rail and strip consume.

### S8. UI interprets engine/state codes partially
- `NightsSettleView.tsx:126-135,398` treats every non-balanced readiness as "not ready". The engine returns `reason: 'already_settled'` (`engine/home-game/ledger.ts:262`), so a settled night shows "Not ready to settle: ₪0" and the tier "Unavailable · waiting".
- After a duel match completes, the Duel coach and table still show the live hand-10 prompt.
- **Fix:** exhaustive `switch` over reason unions (TS `never` check), and room state derived from one phase enum.

### S9. Number formatting bypasses the locale formatter
- `toFixed()` in UI (`PostflopSolverView.tsx:462,1379,1388`).
- RU mixes decimal comma and point in one line: "банк 1,5 bb · SPR 19.5".
- Home shows "₪1000" while Nights shows "₪1,400".
- RU uses both `bb` and `бб`; the catalogue has 27 `bb` and 0 `бб`, while inline strings use `бб`.
- **Fix:** one `formatBb`/`formatMoney`/`formatRatio` path; ban `toFixed` in `src/ui`.

### S10. BiDi isolation and RTL directionality gaps
- Unisolated mixed runs: the HE recorder header renders "bb 50".
- ASCII arrows `->` / `←` are not mirrored: "2♠ 0% -> J♥ 77%" sits over a reversed chart in HE, and the "← All Solver Tools" back button keeps a left arrow.
- The HE tour ignores ArrowLeft: three presses stayed on chapter 1 (`T_tour_he_1920_ch4.png`).
- **Fix:** route mixed strings through `<PokerNotation>`/`bidiLtr`, draw arrows as direction-aware icons, and map arrow keys by `dir`.

---

## 3. Full findings log

Severity: P0 blocker · P1 major · P2 polish · P3 nit. Paths are relative to `.audit-tmp/`.

| ID | Sev | Policy | Where | Screenshot | File:line | What's wrong | Concrete fix |
|---|---|---|---|---|---|---|---|
| F-001 | P0 | P12 / money honesty | Nights › Settle, settled night, all langs | `screens/nights_morning_after__ru_midnight_1920.png` | `NightsSettleView.tsx:126-135, 398`; engine `ledger.ts:262` | Settled night receipt says "Not ready to settle: ₪0" ("Рано рассчитывать: ₪0", "לא מוכן לסגירה: ₪0"); tier badge "Unavailable · waiting" next to the "Settled" chip | Handle `already_settled` as balanced/settled; exhaustive switch |
| F-002 | P0 | Reachability | Nights › Blinds Clock + Phone QR | n/a (no UI route) | `App.tsx:687-720, 1271`; `NightsRoom.tsx:237` | Clock tab exists only in the hidden strip; Welcome ("blinds TV & phone QR") and tour ch.6 advertise an unreachable feature | Add `clock` to the rail; single tab source (S7) |
| F-003 | P1 | P15 / function | Nights › Clock › Phone QR | static | `QrCodeSvg.tsx:228` | `background: var(--card-face)` is undefined, so the background is transparent and dark modules (`--card-ink`) sit on a dark panel; QR is likely unscannable on dark themes (not visually confirmed, because F-002 blocks the route) | Use `--cardface`; add a quiet zone |
| F-004 | P1 | P9 | Review › Hand story, HE | `screens/review__he_midnight_1920.png` | `realizer.ts:269-275` | Hero gets third-person verbs ("אתה העלה") | Second-person forms (`קיפלת/השווית/הימרת/העלית`) |
| F-005 | P1 | P12/P13 | Review › Hand story, EN | `screens/review__en_midnight_1920.png` | `realizer.ts:253,281,298` | "You raised 2.5 bb, BB raised 9.0 bb, You called 7.0 bb" with capital You mid-sentence; Decision 1 card says "Raise 3 bb" for the same action; "in BTN" | to/by mode, lowercase after comma, "on the BTN" |
| F-006 | P1 | P1 | Nights ledger at 1920 | `screens/nights__en_midnight_1920.png` | NightsRoom | Main scrolls 254px; Maya row and Add player hidden under dock | S2 frame + dock padding |
| F-007 | P1 | P1/P11 | 41 states at 1440×820 (Equity 285px, Review 291, Nights 469, Hand 252, Learn 179, Settings Appearance 129, Duel 45-329) | `screens/*_1440.png` | room CSS | Laptop parity broken | S2 |
| F-008 | P1 | P1 | Equity players_10 / range_row at 1920 (180 / 185px); RU equity 46px | `screens/equity_players_10__en_midnight_1920.png` | EquityRoom | Rows push the board/odds tiles under the dock | Cap visible rows, scroll inside table |
| F-009 | P1 | P1 | Duel match result at 1920 (114px) | `screens/training_duel_result__en_midnight_1920.png` | Duel view | "Observed opponent tendencies" and rematch CTA under dock | Two-column result |
| F-010 | P1 | P13 | Duel after match complete | same | Duel store | Coach still says "Hand 10 … Play your range cleanly"; Astra shows ACTION badge on a finished match | Phase-derived coach copy |
| F-011 | P1 | P8 | Solver solved state, all langs | `flows/E_solver_solved.png`, `screens/strategy_texture_subset__*` | `PostflopSolverView.tsx:426,1622` etc. | "OOP leans Check (99%)", "OOP range", "IP range", "OOP EV", "IP EV", "Root (OOP)", "Микс OOP в корне" | `seatRoleLabel` (S4) |
| F-012 | P1 | P9/S1 | Solver node insight, RU/HE | static | `PostflopSolverView.tsx:1622-1640` | Headline and nut note English-only ("OOP holds more strong hands…") | Catalogue keys |
| F-013 | P1 | P9/S1 | "← All Solver Tools" in RU/HE on 4 Solver sub-tools | `screens/strategy_plan_builder__ru_midnight_1920.png` | strategy room | Untranslated back button; arrow unmirrored in HE | Key + icon |
| F-014 | P1 | P18/S1 | Nights debrief, Learn takeaways, `gtoConcepts.ts` | `screens/nights__en_midnight_1920.png` | `NightsRoom.tsx:110-160`, `LearnPathView.tsx:779-786`, `domain/learn/gtoConcepts.ts:47-133` | Em dashes in visible copy in all 3 langs (31 captured states) | Rewrite; extend guard |
| F-015 | P1 | P9 | RU Nights settle | `screens/nights_settle_ready__ru_midnight_1920.png` | `NightsRoom.tsx:111` | "за 4 перевод(а)", "8 бай-ин." robotic plural/abbrev | PluralRules key |
| F-016 | P1 | P9 | RU Nights transfers | `screens/nights_morning_after__ru_midnight_1920.png` | settle view | "Noa переводит Dan" (Latin names can't take dative) | "Noa → Dan ₪250" layout or "Noa: перевод Dan" |
| F-017 | P1 | P9 | HE Nights morning-after | `screens/nights_morning_after__he_midnight_1920.png` | NightsRoom | "(1 ידיים מתועדות)" wrong plural | PluralRules |
| F-018 | P1 | P10 | HE Hand recorder header | `screens/hand__he_midnight_1920.png` | HandRoom header chip | "50 bb · ₪0.5/₪1" renders "bb 50" | Wrap in PokerNotation |
| F-019 | P1 | P10 | HE Equity volatility chart | `screens/equity__he_midnight_1920.png` | `RunoutExplorerPanel.tsx` | Bars reversed while caption "2♠ 0% -> J♥ 77%" still points right | Keep chart LTR (it is a sorted axis) or mirror caption with icon |
| F-020 | P1 | P4 | Duel "Hand action" panel (pre-action and result) | `flows/D_duel_after_fold.png` | Duel view | Empty header panel, right column void | Fill with street log / collapse |
| F-021 | P1 | P4 | Nights "Rebuy · Buy-ins and entries" | `screens/nights__en_midnight_1920.png` | NightsRoom | One-sentence panel, 600px void below | Show selected player detail by default (first playing) |
| F-022 | P2 | P4 | Home Solver engine card | `screens/home__en_midnight_1920.png` | HomeRoom | 300px tall for 2 chips + unlabelled sparkline | Shrink, or show last solve + time |
| F-023 | P2 | P4/P16 | Home Leak map preview | same | HomeRoom | Placeholder bars with no legend; large empty lower half | Real mini heat-row + legend |
| F-024 | P2 | P4 | Home hero below felt | same | HomeRoom | ~200px void under felt CTA | Pull Daily Spot up into hero |
| F-025 | P2 | P4 | Plan builder "What this plan opens" | `screens/strategy_plan_builder__en_midnight_1920.png` | strategy | Lone "—" glyph as content (also a P18 dash) | Empty-state sentence only |
| F-026 | P2 | P4 | Nights KPI strip 1462×84 | `screens/nights__en_midnight_1920.png` | `NightsRoom` bentoStrip | Pancake; repeats ledger tiles below | Merge with ledger summary |
| F-027 | P2 | §9 no duplication | Nights ledger | same | NightsRoom | "In ₪1,400" ×3, "Still on the table ₪370" ×2 on one screen | Keep one |
| F-028 | P2 | §9 no duplication | Review summary bar vs Decisions-vs-luck | `screens/review__en_midnight_1920.png` | ReviewRoom | EV, Luck, Total shown twice | Bar = identity only |
| F-029 | P2 | §9 no duplication | Solver teacher strip vs Node actions insight | `flows/E_solver_solved.png` | PostflopSolverView | Same "Check 99%" message twice | Drop one |
| F-030 | P2 | §9 no duplication | Duel bet panel | `flows/D_duel_after_fold.png` | Duel view | Price line duplicated ("2.5 bb · Astra needs 1.5 bb…" and "Selected size: …") | One line |
| F-031 | P2 | §9 one primary | Solver solved | `flows/E_solver_solved.png` | PostflopSolverView | Two accent CTAs ("Solve spot", "Quiz me") | One accent |
| F-032 | P2 | P6 | Plan builder 85% bold text, Hand flop grid 76%, Leak map 75%, Equity 64% | sweep.json `boldRatio` | room CSS | Everything competes | Regular weight for chips/labels |
| F-033 | P2 | P16 | Solver 13×13 matrix | `flows/E_solver_solved.png` | PostflopSolverView | No colour legend; convergence sparkline unlabelled | Legend row + axis caption |
| F-034 | P2 | P16 | Review "Decisions vs luck" bars | `screens/review__en_midnight_1920.png` | ReviewRoom | Negative values draw positive-length bars; no zero axis | Diverging bars around 0 |
| F-035 | P2 | P16 | Home "This week" bars | `screens/home__en_midnight_1920.png` | HomeRoom | No values/tooltip | Hover count |
| F-036 | P2 | P16 | Equity next-card matrix | `screens/equity__en_midnight_1440.png` | RunoutExplorerPanel | Strikethrough (dead/known) cards unexplained | Legend item |
| F-037 | P2 | P15 | Daylight Home felt label "Big Slick" | `screens/home__en_daylight_1920.png` | HomeRoom felt | Near-invisible green on green; leak bars invisible | `--on-felt` token |
| F-038 | P2 | P7 | Coverage gaps | static | — | PokerTerm used in 6 room files only; 0 in Home, Learn, Nights, Settings, most Training views. Glossary (26 terms) lacks implied odds, range advantage, c-bet, 3-bet, SRP, VPIP/PFR, exploitability, fold equity, polar/merged, BB ante, Chip EV | Add terms; wrap jargon |
| F-039 | P2 | P7 | Welcome + Model Library copy | `flows/W_welcome_en_1920.png`, `flows/E_model_library.png` | WelcomeModal | "native Rust DCFR solver", "ONNX", "INT8", "Golden v2 Neural Flop Student · Training in progress" to first-timers | Plain-language copy; dev details in About |
| F-040 | P2 | §4 honesty | Model Library | `flows/E_model_library.png` | model library | "Community registry … will appear once the registry goes live": promises an unbuilt online feature (conflicts with no-cloud-early) | Remove or move to IDEA_BANK |
| F-041 | P2 | §4 no fake authority | Home studio cards, Hand recorder, Review | `screens/home__en_midnight_1920.png`, `screens/hand_done__en_midnight_1920.png` | i18n | "biggest-pot GTO review", "Check GTO", "Ready for GTO Review", "בדוק GTO" | "Solver check" + tier |
| F-042 | P2 | P17 | Command palette | `flows/B_palette_enter_result.png` | CommandPalette | Typing immediately after Ctrl+K drops first char ("AK vs…" → "K vs…" → 0 results) | Focus input synchronously; buffer keys while opening |
| F-043 | P2 | UX | Command palette | `flows/B_palette_AK_vs_QQ_on_.png` | CommandPalette | Parsed spot listed under "Saved matchups" | "Open spot" group |
| F-044 | P2 | P10 | HE guided tour | `flows/T_tour_he_1920_ch4.png` | `GuidedTour.tsx` | ArrowLeft does not advance in RTL (stayed ch.1 after 3 presses) | Map by `dir` |
| F-045 | P2 | P9 | RU/HE Hand recorder street rail | `screens/hand__ru_midnight_1920.png` | HandRoom | "PREFLOP FLOP TURN RIVER" English caps | Keys |
| F-046 | P2 | P9 | RU/HE Duel coach | `screens/training_duel_preflop__ru_midnight_1920.png` | duel copy | "(preflop, банк 1,5 bb)" English street name; "flop" | Street label keys |
| F-047 | P2 | P9/S9 | RU bb vs бб | catalogue vs inline | ru.ts / tsx | Both units on the same screens | Pick one per TERMINOLOGY.md |
| F-048 | P2 | P9 | RU realizer | static | `realizer.ts:263` | "заколлировали" unnatural | "заколлили" / "сделали колл" |
| F-049 | P2 | P9 | RU/HE "Review biggest pot", "Walk", "Setup · …", "Chip EV", "Pot Price & EV" in HE coach | sweep latin list | various | Untranslated UI | Keys |
| F-050 | P2 | P9 | Solver texture subset table RU/HE | `screens/strategy_texture_subset__ru_midnight_1920.png` | strategy | "Cash 100bb · BTN vs BB SRP (Check / 33%…)", "Check 85,5% · Bet 33% 11%" all English | Localise action names |
| F-051 | P2 | P9 | Learn glossary RU/HE | `screens/learn_glossary__ru_midnight_1920.png` | learn | English headwords lead (e.g. "Fold", "Range") with local term second; fine for lingo but inconsistent with other rooms | Decide order in TERMINOLOGY.md |
| F-052 | P2 | P12 | Equity Pot Price tile | `screens/equity__en_midnight_1440.png` | EquityRoom | "Need 25.0%" with no bet entered; assumed price undisclosed | Label assumption |
| F-053 | P2 | P1 | Plan builder 1920 (19px) / RU (76px); Hand RU (9px) | sweep | strategy, hand | Small overflows | S2 |
| F-054 | P2 | P1 | Settings Appearance / Teacher / Shortcuts at 1440 (129/109/29px) | sweep | SettingsRoom | Overflow | S2 |
| F-055 | P2 | S6 | Review mini-cards ignore 4-colour deck | static | `ReviewRoom.module.css:468-473` | Reads `data-four-color`, never set | Use `data-deck-colors='four'` |
| F-056 | P2 | P14 | Command palette list | static | `CommandPalette.module.css:148` | Ungated `scrollbar-width: thin` disables the custom `::-webkit-scrollbar` in Chromium 121+ | Gate in `@supports not selector(...)` like base.css |
| F-057 | P2 | felt rule | Hand recorder table | `screens/hand__he_midnight_1920.png` | FeltTable | "Fold" bubbles sit on the rim (UTG/HJ) | Offset bubbles inward |
| F-058 | P2 | UX | Duel result hand detail | `screens/training_duel_result__en_midnight_1920.png` | duel | Raw shorthand "f" shown as the hand story | Render action line |
| F-059 | P3 | S6 | `--row-idx`, `--home-step` never set | static | `EquityRow.module.css:14`, `TrainingRoom.module.css:338`, `HomeRoom.module.css:439` | Stagger is dead code | Set or delete |
| F-060 | P3 | S6 | `--surface2`, `--bevel-hi` undefined (fallback masks) | static | AskTeacherMenu, Chip, SmartHoverCard, ShortcutSheet, HandRoom | Silent fallback | Define tokens or drop |
| F-061 | P3 | S9 | Home "₪1000" vs Nights "₪1,400" | screens | HomeRoom | No grouping | Shared money formatter |
| F-062 | P3 | P18 | ASCII "->" in 4 catalogue strings per locale and Equity caption | static | locales, RunoutExplorerPanel | Arrow glyph style | Icon / "→" |
| F-063 | P3 | code | Test hook shipped to production | static | `src/main.tsx:15` | `window.__riverlineTest` can mutate state; 8 kB chunk | Gate behind `import.meta.env` or `?test` |
| F-064 | P3 | build | Circular chunk `domain-core -> ui-kit -> domain-core` | build log | `vite.config.ts` manualChunks | Load-order fragility | Move shared util out of one chunk |
| F-065 | P3 | catalogue | Russian text in EN/HE catalogues | static | `en.ts`, `he.ts` keys `kit.button.russianLong`, `kit.input.russianLongReason` etc. | Fixture data in product catalogue | Move to kit fixtures |
| F-066 | P3 | UX | Welcome "Skip" vs "Jump straight in" | `flows/W_welcome_en_1920.png` | WelcomeModal | Two exits, unclear difference | One exit |
| F-067 | P3 | P9 | Settings About licence purposes English in RU/HE | `screens/settings_about__ru_midnight_1920.png` | settings | Acceptable for package names; purpose lines could translate | Optional |
| F-068 | P3 | UX | Equity header | `screens/equity__en_midnight_1440.png` | EquityRoom | 5 equal-weight buttons, no primary | Group into menu |
| F-069 | P3 | UX | Plan builder | `screens/strategy_plan_builder__en_midnight_1920.png` | strategy | Two separate position selectors on one screen | One selector |
| F-070 | P3 | UX | Home Daily Spot | `flows/C_home_dailyspot_after.png` | HomeRoom | Verdict doesn't restate your pick; "7 bb" unlabelled | "You chose Bet 33% · pot 7 bb" |

Clean results (measured, no defect):
- 0 `console.error` / `pageerror` across 290 states, 30 rapid room switches, tour and palette.
- Welcome and all 6 tour chapters are portaled to `body`, cover the full viewport (1920×1080 and 1440×820) at z 60, and pass the hit-test at 3 points on every chapter in EN/RU/HE. Escape closes them.
- Live language switch inside Welcome flips `dir` to `rtl`.
- Home Daily Spot reveal: main scrollHeight 938 → 938 (no geometry shift).

---

## 4. Expert design and UX suggestions

1. **Information density by height, not width.** At 820px, collapse the teacher strip into a one-line ticker and merge KPI strips into panel headers. Let tables own scroll. Desktop poker tools (PokerTracker, GTO Wizard) keep the action surface fixed and scroll only lists.
2. **One hero per room.** Home's felt is beautiful but surrounded by 7 equal cards. Make Daily Spot and "continue where you left off" the hero, and demote engine status to a top-bar dot.
3. **Quiet the type.** Reserve weight 600+ for one figure per panel; uppercase eyebrows already carry hierarchy.
4. **Charts that explain themselves.** Every chart gets a one-line caption and a legend chip row (GTO Wizard's colour key under the matrix is the industry norm). Use diverging bars around a zero line for EV/luck.
5. **Empty states that teach.** Replace placeholders with a sample ("Here is what this looks like with 20 hands") clearly marked as example.
6. **Motion:** the stagger variables are dead (F-059). Either wire a 40 ms row stagger on Equity/ledger lists or remove them.
7. **Nights as a TV product.** Once Clock is reachable, give it a full-screen focus mode with oversized blinds and a dimmed ledger, and a QR on a white card.
8. **Solver workflow.** Put "Solve" in the board header, show the matrix immediately in a skeleton state, and keep one accent CTA that changes from Solve to Quiz after solving.

## 5. Net-new feature and QOL ideas (for `docs/IDEA_BANK.md`, not built)

- **Spot diff:** compare two solves (board or size change) as a matrix delta heat map.
- **Review "story mode":** scrub the hand on the felt with the narrative line highlighting in sync.
- **Session Pad → drill:** one click turns a pad note with a hand into a Quick drill spot.
- **Ledger CSV/clipboard export** formatted for Bit/PayBox transfers (Israel home games), plus a per-player share link rendered as QR.
- **Range builder from shorthand:** type "22+, A2s+, KTo+" and see combos and matrix live (reuse the Equity parser).
- **Keyboard-first table:** F/C/R/A plus number keys for presets, shown as a cheat-strip under the duel table.
- **"Why this badge?" everywhere:** the tier tooltip exists in places; make it a kit behaviour of `Chip tier`.
- **Locale QA mode:** a `?i18nDebug=1` flag that outlines any text node not coming from the catalogue. It would have caught S1 instantly.

## 6. Screenshot inventory and coverage

- **290 sweep screenshots** (`.audit-tmp/screens/`):
  - 39 non-kit F1 states × EN Midnight 1920, EN Midnight 1440, RU Midnight 1920, HE Midnight 1920 and EN Daylight 1920.
  - 10 spot states × EN Paper 1920, EN Contrast 1920 and EN Midnight 1024×768.
  - Each has measurements in `sweep.json`: scroll overflow, dock overlap, pancakes, clipped text, raw OOP/IP, dashes, Latin words in RU/HE, bold ratio, console errors.
- **Flow screenshots** (`.audit-tmp/flows/`, ~35):
  - Welcome in EN/RU/HE and at 1440, including the live HE switch and Daylight selection.
  - Tour chapters 1-6 (EN 1920, plus ch1/ch4 for the 1440, RU and HE runs).
  - Palette in 4 queries, room spam, shortcut sheet.
  - Home daily spot and live hand.
  - Duel pre-action, fold selected, equity popup.
  - Solver pre and solved, cell hover, context menu, Model Library, More tools.
  - Nights New-night modal.
- **Visually inspected by me:** ~20 images (listed in the findings). The rest were measured, not eyeballed.
- **Not covered (honest gaps):**
  - Felt, Slate and Dusk themes; 4-colour deck and reduced-motion toggles.
  - Custom palette contrast warning.
  - Equity Ctrl+Z/Shift+Z and dragging the equity popup.
  - Review "Check GTO" inline solve; Record-hand typed/invalid flows. These were captured as presets only, not driven by input.
  - Nights create / rebuy / cash-out by input.
  - Each Learn lesson individually; Pokerdle, Boss Rush, Leak/Limp Lab, Range Paint, Gauntlet, 6-max Orbit beyond the hub.
  - Hover cards in RU/HE: the selector found no triggers on Playbook, which is consistent with F-038.
  - QR rendering (blocked by F-002).
  - Rust solver / Tauri wiring: not read.
