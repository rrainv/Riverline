# Checking changes

The rule behind this page: never work the same answer out twice, and never measure finer than the decision needs.

## Three speeds

| When | Command | Budget |
|---|---|---|
| While working | `npm run check:quick` | 1 minute |
| Before merging | `npm run check:merge` | 5 minutes |
| On every push, by GitHub | CI: all tests, build, layout and theme audits | nobody waits |

The layout and theme audits are not run locally before a merge. Run one room by hand (`--room=`) only for a new or changed screen.

A check over its budget is a defect in the check: fix or split it, do not wait it out.

## Pass lines, written before measuring

Stop measuring as soon as the line is clearly met or clearly missed.

| Change | Passes when |
|---|---|
| Any code | `check:quick` passes; `check:merge` before it reaches `main` |
| A judging or display rule about postflop answers | `check:spots` finds no fault on a line shown as normal |
| A solver, its network or its round count | Solve the saved set again with no fault, and lose under 1% of the pot on three exactly scored flops (under 3% on the worst). No finer than that |
| Speed | The same boards, before and after, one at a time on an idle machine. Under 20% faster is not worth added complexity |
| Preflop tables | The every-spot tests pass (in `check:merge`); solve one small table first, then all |
| Screens | One screenshot of the changed state; the owner judges the looks |

## Saved postflop spots

80 random spots, each decision asked for answers that no correct strategy could give (`src/domain/review/postflopSanity.test.ts`). The solvers' answers are kept in `data/saved-spots` (not in git, 14 MB).

- `npm run check:spots` replays them in about 30 s. No solver runs.
- A fault that is already written down is listed as known in the test, so only new ones fail it.
- After a solver or network change the saved answers count as old and the check fails. Solve them again (about 10 minutes, once):

```powershell
cargo build --release --manifest-path src-tauri/Cargo.toml --example solve_server
$env:ORT_DYLIB_PATH="$PWD\.tmp\ort120\onnxruntime.dll"; $env:SOLVE_SERVER="$PWD\src-tauri\target\release\examples\solve_server.exe"; $env:SOLVE_MODEL="$PWD\src-tauri\resources\models\C4_split_1024x3_int8.onnx"; npx vitest run src/domain/review/postflopSanity.test.ts
```

A mistake found anywhere becomes a new rule in that test, so it is caught from then on.

## Long runs

- Say how long before starting. At twice that, stop and say so.
- One heavy job at a time on the owner's PC.
- Nothing over five minutes holds up the next step or a reply.
