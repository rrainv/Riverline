# Slice: stable update channel (`AK-8`)

**After this slice the owner can:** push a tag and get an audit build that only they install, then promote that build with one command so friends' installed copies offer it as an update; nothing reaches friends until it is promoted.

**Budget:** small. Release workflow plus one helper script and docs; no app code unless question 2 says otherwise.

## How it works today
- A `v*` tag push runs `.github/workflows/release.yml`, which publishes a normal GitHub release with the installer and a signed `latest.json`.
- Installed copies check `https://github.com/rrainv/Riverline/releases/latest/download/latest.json` at startup (`TopBar.tsx`) and offer a one-click install. GitHub's "latest" is the newest release that is not a draft or pre-release, so **every tag reaches every installed copy**.

## After
- **Tag push → pre-release ("audit build").** `release.yml` publishes with `prerelease: true` and a body that says "Audit build, not offered to installed copies". GitHub's "latest" ignores pre-releases, so installed copies never see it. The owner installs it from its release page.
- **Promote → stable.** `gh release edit vX.Y.Z --prerelease=false --latest`, wrapped as `npm run release:promote -- vX.Y.Z` (a short Node script in `tools/` that checks the release exists, has `latest.json` and the installer, then flips it). From then on installed copies offer it. A manual "Promote to stable" button in GitHub Actions (`workflow_dispatch`) does the same without a terminal.
- **Roll back.** Mark a newer bad stable build as pre-release again (`npm run release:promote -- vOLD` re-promotes the previous one). Installed copies that already updated stay on it; the updater never downgrades, so a fix goes out as a new promoted version.
- **First stable build:** v0.3.0, when the friends beta is ready. Until then v0.2.35 stays "Latest" (nobody else has the app).
- The friends' download link is `https://github.com/rrainv/Riverline/releases/latest`, which always lands on the newest stable installer.

## What is in
- `release.yml`: `prerelease: true`, new release body; CI still runs typecheck and check:raw before the build (unchanged).
- `tools/release-promote.mjs` + `package.json` script `release:promote`; a `promote.yml` workflow with a version input.
- Docs: a short "Releasing" section in `docs/README.md` (tag, install, promote, roll back); `DECISIONS.md` entry.
- No new dependency (uses `gh`, already used here). No storage, engine or kit change.

## What is out
- An in-app channel switch (see question 2).
- The Mac browser build's hosting (`AK-9`), a separate slice.
- Making the repository private (`AK-11`).

## Risks and edge cases
- A tag pushed by mistake is harmless: it is a pre-release.
- `latest.json` must be on the promoted release, or the updater finds nothing; the promote script refuses a release without it.
- GitHub keeps marking a promoted release as "Latest" only if `--latest` is passed; the script always passes it.
- Not testable end to end without pushing a real tag (it builds on GitHub's Windows runner and uploads a release). I can test the script against an existing release by flipping v0.2.34 to pre-release and back, with your yes.

## Questions for the owner (each with a recommendation)
1. **Promote how?** Recommendation: both the `npm run release:promote` command and the GitHub Actions button; you use whichever is at hand.
2. **Your own copy.** With this, your installed app also only updates to stable builds; audit builds you install by hand from the release page. Recommendation: accept that for now. The alternative is a Settings switch "Update channel: Stable / Audit" that reads a second rolling `latest.json`; it is about half a day more, touches the Rust updater and adds a stored setting.
3. **Test on a real release?** Recommendation: yes, flip v0.2.34 to pre-release and back once to prove the script, then leave everything as it is now.

## Done means
- A tag push produces a pre-release; `releases/latest` still points at the newest promoted build.
- `npm run release:promote -- vX.Y.Z` and the Actions button both promote, and refuse a release without `latest.json`.
- typecheck, lint, knip, check:raw, check:copy pass; `docs/STATE.md` and `DECISIONS.md` updated.
