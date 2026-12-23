# Third-party dependencies and licences

Every external package and bundled font used by Riverline is recorded here before shipping.
Copyleft code is excluded by policy (`docs/DECISIONS.md` B20).

## Bundled fonts (offline, no network requests)

| Asset | Source package | Subsets bundled | Licence |
|---|---|---|---|
| Inter (variable `wght`) | `@fontsource-variable/inter@5.3.2` | Latin, Latin-ext, Cyrillic, Cyrillic-ext (`woff2`) | SIL Open Font License 1.1 (`OFL-1.1`) |
| Rubik (variable `wght`) | `@fontsource-variable/rubik@5.3.1` | Latin, Latin-ext, Cyrillic, Cyrillic-ext, Hebrew (`woff2`) | SIL Open Font License 1.1 (`OFL-1.1`) |

## Runtime dependencies

| Package | Version | Purpose | Licence |
|---|---|---|---|
| `preact` | `11.3.0` | UI component runtime | `MIT` |
| `@preact/signals` | `2.12.0` | Reactive signal state (with `@preact/signals-core@1.15.0`) | `MIT` |
| `@fontsource-variable/inter` | `5.3.2` | Local Inter variable font files | `OFL-1.1` |
| `@fontsource-variable/rubik` | `5.3.1` | Local Rubik variable font files | `OFL-1.1` |

The installer also carries ONNX Runtime 1.20.1 (MIT), Tauri and the Rust crates they need. Every notice is in
`src-tauri/resources/LICENCES.txt`, installed next to the app. Run `npm run licences` after any shipped dependency changes.

## Development and build dependencies

| Package | Version | Purpose | Licence |
|---|---|---|---|
| `vite` | `8.4.4` | Build tool and dev/preview server | `MIT` |
| `@preact/preset-vite` | `2.10.6` | Preact JSX transform for Vite | `MIT` |
| `typescript` | `7.1.2` | Strict TypeScript type checker | `Apache-2.0` |
| `vitest` | `5.1.2` | Unit and behaviour test runner | `MIT` |
| `jsdom` | `31.3.0` | DOM, `localStorage`, and History/URL environment for Vitest | `MIT` |
| `playwright` | `1.66.1` | Headless Chromium runner for layout and theme audits | `Apache-2.0` |
