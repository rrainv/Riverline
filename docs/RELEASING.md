# Releasing (`AK-8`)

Two channels: **audit builds** (every tag, for the owner) and **stable** (what installed copies update to).

1. **Audit build.** Bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, commit, then push a tag such as `v0.3.0`. `.github/workflows/release.yml` builds the Windows installer on GitHub and publishes it as a **pre-release**. Installed copies are not offered it. Install it by hand from its release page.
2. **Promote to stable.** When the build is good, run `npm run release:promote -- v0.3.0`, or GitHub → Actions → "Promote release to stable" → Run workflow with the tag. The script checks the release has `latest.json` and the installer, clears the pre-release flag and marks it "Latest". Installed copies offer it at their next start.
3. **Check without changing anything:** `npm run release:promote -- v0.3.0 --dry-run`.
4. **A bad stable build.** The updater never downgrades. Fix forward: tag a new version, check it, promote it.

Friends download from <https://github.com/rrainv/Riverline/releases/latest>, which always shows the newest stable installer. Installed copies read `releases/latest/download/latest.json`.
