# Riverline

A poker study desk for No-Limit Hold'em that runs on your own computer: play and drill spots, record the hands you actually played, and review each decision apart from the luck of the cards.

![Home](docs/screenshots/home.png)

## What you can do

- **Play without setup:** deal a hand, a 10-hand heads-up duel, a spot sandbox, quick drills and timed gauntlets.
- **Record and review:** type a hand in one line or tap it in, then see the price, your equity against an assumed range and where your action sits in a baseline.
- **Solve:** a local postflop solver, equity and range tools, and solved preflop tables.
- **Run a game night:** players, stacks and settlements.
- **Three languages:** English, Russian and Hebrew (right to left), in seven themes.

| Drill | Review |
|---|---|
| ![Quick drill](docs/screenshots/drill.png) | ![Hand review](docs/screenshots/review.png) |

![Postflop solver](docs/screenshots/solver.png)

## What it will not do

- No help while you are playing for money. Riverline is for study.
- No accounts, no cloud: your hands stay on your device.
- No language model running inside the app.
- No claim of perfect play. Every figure carries how sure it is: Exact, Verified, Estimated or Unavailable.

The preflop tables and the neural flop solve are estimates made by this project, not measured against a commercial solver. Known weak spots are listed in [docs/BUG_INBOX.md](docs/BUG_INBOX.md).

## Status

Early and in daily development. Windows desktop builds are on the [releases page](https://github.com/rrainv/Riverline/releases); most are pre-releases made for review. There has been no public release yet, and no licence is granted.

## Run from source

Needs Node.js. The desktop build also needs Rust and the Tauri CLI.

```
npm install
npm run dev
```

```
npm run tauri:dev
```

## Checks

```
npm run typecheck
npm test
npm run golden
npm run check:raw
npm run check:copy
npm run lint
npm run knip
npm run audit:layout
npm run audit:theme
```

## Where to read next

| Topic | File |
|---|---|
| What is true now | [docs/STATE.md](docs/STATE.md) |
| Decisions | [docs/DECISIONS.md](docs/DECISIONS.md) |
| Solver plan | [docs/SOLVER_PLAN.md](docs/SOLVER_PLAN.md) |
| Rules for contributors and agents | [AGENTS.md](AGENTS.md) |
