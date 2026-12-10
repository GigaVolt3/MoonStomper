# Unified Differential Update System (Android BSDIFF + Windows Velopack)

This document describes MoonStomper's differential update architecture across Flutter Android, Flutter Windows, the Cloudflare Worker gateway, the Node/Render API manifest endpoint, and GitHub Actions release automation.

---

## 1. Architecture Overview

- **Single Delivery Gateway:** Cloudflare Worker (`https://moonstepdownload.voltz-01.workers.dev`) streams release binaries, patches, `.nupkg` packages, and feeds directly from GitHub Releases without buffering large payloads or exposing GitHub tokens.
- **Manifest Discovery:** Render backend (`GET /api/updates/manifest`) continues serving backward-compatible fields for older clients (`<= 1.0.30`) while attaching `differential` metadata for `protocol=2` clients (`>= 1.0.31`).
- **Automatic Future-Proofing:** Every release dynamically queries the previous `N` (default `5`) published releases on GitHub, generates binary patches/deltas, prunes oversized patches (`>= 85%` of full package size), verifies every output cryptographically, uploads binary assets first, and publishes manifests only after every asset is verified.
- **Fail-Closed Base Verification (never generate a wrong-base patch):** Cached previous APK/NUPKG bases are validated against the published GitHub asset size + SHA-256 `digest` and discarded/re-downloaded on mismatch. Generation with `--fetch-previous` aborts if the release listing cannot be verified, and asserts every selected base's SHA-256 equals the fetched digest before diffing. `build-pc.mjs` additionally purges any unverified `*-full.nupkg`/`*-delta.nupkg` from the Velopack output dir before `vpk pack` (without `--fetch-previous` it degrades to full-only). A patch/delta can therefore never be generated against a local build that users do not have installed — this was the root cause of the 1.0.32→1.0.35 full-download fallback (patch generated against a stale local `previous/MoonStomper-1.0.32.apk`).

---

## 2. Windows Velopack Evaluation & Integration

### Why Velopack (`vpk` + `Update.exe` + Dart Orchestrator) vs NSIS / `velopack_flutter`
1. **NSIS limitations:** Monolithic `MoonStomper-Setup.exe` (~25.7 MB) downloads and overwrites all Flutter DLLs, `icudtl.dat`, `data/flutter_assets/`, and WebRTC/Opus native plugins on every update.
2. **Direct Velopack (`vpk` + `Update.exe` + C++ lifecycle hooks + Dart `WindowsVelopackUpdater`) vs `velopack_flutter`:**
   - Requires **zero Rust toolchain (`cargo`/`rustup`)** in developer environments or Linux test runners.
   - Gives full control over HTTP `Range` resume, exponential-backoff retries, `UrlPolicy` host allowlisting, SHA-256 verification of both delta and reconstructed `-full.nupkg` packages, separate download vs reconstruction progress, and cooperative cancellation.
   - `moonstomper_app/windows/runner/main.cpp` intercepts Velopack's `--veloapp-install`, `--veloapp-updated`, `--veloapp-obsolete`, and `--veloapp-uninstall` hooks before initializing the Flutter UI.

### Directory Layout & User Data Safety
Velopack installs into `%LOCALAPPDATA%\MoonStomper`:
- `%LOCALAPPDATA%\MoonStomper\Update.exe` — atomic patcher & applier
- `%LOCALAPPDATA%\MoonStomper\current\` — replaceable application payload (`moonstomper_app.exe`, `flutter_windows.dll`, `icudtl.dat`, `data\`, plugin DLLs)
- `%LOCALAPPDATA%\MoonStomper\packages\` — cached `-full.nupkg` baseline for future delta updates

User data remains strictly outside `current/`:
- Settings & preferences: `%APPDATA%\MoonStomperApp\moonstomper_storage.json`
- Secure tokens: Windows Credential Manager (`flutter_secure_storage`)
- Local cache DB: `%LOCALAPPDATA%\MoonStomperApp\cache\moonstomper_cache_db.json`
- Portable mode: `<PortableRoot>\.portable` with optional `<PortableRoot>\portable_data\` outside `current\`.

### One-Time Migration from Legacy NSIS Installations
1. Existing `<= 1.0.30` NSIS users detect `WindowsInstallMode.legacyNsis` (no `Update.exe` next to the executable) and download `MoonStomper-win-Setup.exe` (or legacy `MoonStomper-Setup-<ver>.exe` if older).
2. `MoonStomper-win-Setup.exe` installs into `%LOCALAPPDATA%\MoonStomper\` and launches the new version.
3. On first startup inside Velopack, `WindowsVelopackUpdater.runOneTimeNsisMigrationIfNeeded()` detects `HKCU\Software\MoonStomper\InstallDir`, silently uninstalls the old NSIS copy (`Uninstall.exe /S` or registry cleanup), and preserves `%APPDATA%\MoonStomperApp` and `%LOCALAPPDATA%\MoonStomperApp`.

---

## 3. Android BSDIFF40 Differential Updates

1. **Exact Signed-APK Patching:** CI generates `BSDIFF40` patches (`MoonStomper-<from>-to-<to>.bsdiff`) directly from exact release-signed APKs and verifies `sha256(bspatch(oldApk, patch)) == sha256(newApk)` before publishing.
2. **On-Device Reconstruction:** `BsdiffPatcher` streams `bzip2` blocks (`StreamingBZip2Reader`) inside a background Dart `Isolate` (< 10 MB RAM) using the device's installed `sourceDir` APK as base, never modifying the reconstructed signed APK.
3. **Multi-Layer Verification:** Before invoking `PackageInstaller`, `UpdateInstallerHelper.kt` verifies:
   - File SHA-256 against the release manifest
   - Package ID (`com.moonstomper.chat`)
   - Version code (`>=` installed, no downgrade) and expected version name
   - Signing certificate SHA-256 matches both the currently installed APK and the manifest
4. **Full Fallback & Permissions:** Missing base APK, corrupt patch, oversized patch (`>= 85%` of full APK), or hash mismatch cleans up temporary files and automatically falls back to full APK download. `PackageInstaller` sessions handle `canRequestPackageInstalls()` permission prompts, user confirmation, and cancellation cleanly.

---

## 4. Cloudflare Worker Routes

| Route | Behavior | Caching |
| --- | --- | --- |
| `GET /pc`, `/pc/:version` | Streams Windows installer (legacy compatible) | Immutable if versioned; revalidated if unversioned |
| `GET /mobile`, `/mobile/:version` | Streams Android full APK | Immutable if versioned |
| `GET /android/manifest.json` | Returns v2 differential Android manifest | `max-age=60, must-revalidate` |
| `GET /android/patches/:filename` | Streams `.bsdiff` patch with `Range` & `X-Checksum-Sha256` | `max-age=31536000, immutable` |
| `GET /android/apks/:filename` | Streams versioned `.apk` with `Range` & `X-Checksum-Sha256` | `max-age=31536000, immutable` |
| `GET /windows/releases.win.json` | Returns aggregated Velopack Windows feed | `max-age=60, must-revalidate` |
| `GET /windows/packages/:filename` | Streams `.nupkg`, `Setup.exe`, or `Portable.zip` | Immutable for `.nupkg`/versioned `.exe` |

---

## 5. Release Commands

```bash
# 1. Bump & verify version sync across package.json, pubspec.yaml, beta/version.json, AppVersion, Gradle, NSIS
npm run bump -- --all
npm run version:check

# 2. Build Windows release + Velopack full/delta NUPKGs + Setup + Portable + NSIS fallback
node scripts/build-pc.mjs --fetch-previous --velopack

# 3. Generate & self-verify Android BSDIFF patches against previous 5 releases
node scripts/generate-android-patches.mjs --fetch-previous --history-window 5

# 4. Dry-run or publish two-phase draft release (binaries first -> verify -> manifests -> publish)
node scripts/publish-release.mjs all --dry-run
node scripts/publish-release.mjs all
```
