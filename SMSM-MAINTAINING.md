# Maintaining Save PS5 SMSM

This repository is GarlicTransfer (earthonion, GPL-3.0) plus the SMSM layer.
`package.json` → `smsm.upstreamVersion` records which upstream release it is built on.

## What the SMSM layer touches

Files owned by SMSM (upstream never edits them, so merges cannot conflict):

| File | Purpose |
| --- | --- |
| `electron/locales/ar.js` | Arabic catalog (keys = English source strings) |
| `electron/smsm.css` | Gold glass look, top header + tabs, RTL fixes |
| `electron/skins/smsm/` | SMSM Gold palette + round logo |
| `electron/smsm_migrate.cjs` | First run: import settings from an installed GarlicTransfer |
| `tools/smsm/i18n_coverage.py` | Lists strings with no Arabic translation |
| `.github/workflows/build.yml` | Windows build + GitHub Release on `v*` tags (replaces upstream's) |
| `.github/workflows/upstream-watch.yml` | Daily: opens an issue when upstream releases |
| `README.md`, `SMSM-MAINTAINING.md`, `RELEASE_NOTES.md` | Docs (upstream README kept as `README.upstream.md`) |
| `build/icon.ico`, `build/icons/*`, `electron/icon*.png` | SMSM icons |

Small edits inside upstream files (expect occasional merge conflicts here):

- `electron/i18n.js`: `DEFAULT_LOCALE = 'ar'` (Automatic → Arabic) and `dir="rtl"` for RTL locales.
- `electron/index.html`: title, brand markup, `smsm.css` link, `locales/ar.js` script.
- `electron/config.cjs`: requires `ar.js`; defaults `uiLayout: 'smsm'` and `uploadDisplayName: 'Save PS5 SMSM'`.
- `electron/main.cjs`: calls `smsm_migrate.cjs`; window background; app-name strings.
- `electron/skin_appearance.js`: brand name/subtitle.
- `electron/renderer.js`: default upload display name.
- `electron/updates.cjs`: `UPDATE_REPO` and asset-name pattern `Save-PS5-SMSM-*`.
- `package.json`: name, version, productName, appId, icon, NSIS artifact name and publish target.
  `executableName` stays `GarlicTransfer` because `Garlic-Firewall-Helper.bat` looks for `GarlicTransfer.exe`.
- Tests updated for the above: `i18n`, `skins`, `console_locator_config`, `updates`, `update_prompt`.

## When upstream releases a new version

The *Watch upstream GarlicTransfer* workflow opens an issue. Then:

```powershell
git remote add upstream https://github.com/earthonion/GarlicTransfer.git   # once
git fetch upstream --tags
git checkout main
git merge vX.Y.Z            # resolve conflicts: keep upstream logic + the SMSM edits listed above
python tools/smsm/i18n_coverage.py   # translate every printed string in electron/locales/ar.js
```

Then:

1. Bump `version` (e.g. 1.0.0 → 1.1.0) and set `smsm.upstreamVersion` to `X.Y.Z` in `package.json`.
2. Write what changed in Arabic in `RELEASE_NOTES.md`.
3. `npm run check` and `node --test tests/*.test.cjs`.
4. Commit, then `git tag v1.1.0` and `git push origin main --tags`.
5. The build workflow publishes the release, and installed apps show the update prompt.

Release tags must match `package.json` `version`; the installer asset is named
`Save-PS5-SMSM-Setup-<version>.exe`, which the update check requires.
