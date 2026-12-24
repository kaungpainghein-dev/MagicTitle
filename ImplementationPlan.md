# Implementation Plan — Configurable Setup, Hugging Face Model Downloader & `esbuild` Release

## Goal
Ship MagicTitle as an `esbuild`-bundled ESM release on GitHub Releases with:
- First-time interactive setup wizard (configurable `modelsPath` and `outputPath`).
- Live model list fetched from Hugging Face (`ggerganov/whisper.cpp`) showing accurate MB sizes, a `None / Skip` option, and a streaming download progress bar.
- Configurable or auto-downloaded `ffmpeg` and `yt-dlp` binaries during setup.
- Required/optional API key setup (`GROQ_API_KEY`, `GEMINI_API_KEY`) for cloud transcription and Myanmar translation.

> **Decision:** Native `.exe` (Node SEA / `postject`) is dropped in favor of bundling with `esbuild --format=esm` and publishing on GitHub Releases.

---

## Key Technical Notes
- **Hugging Face API (do not scrape HTML):**
  - List endpoint: `https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/main`
  - Filter strictly to: `type === 'file' && path.endsWith('.bin') && !path.startsWith('for-tests-')`
    - *Note:* `.mlmodelc.zip` files in that repo are CoreML models for macOS/Apple Silicon only and must be excluded on Windows.
  - Size calculation: use `item.lfs?.size ?? item.size` (Git LFS pointer `size` is ~130 bytes).
  - Download endpoint: `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/<filename>?download=true` (follows 302 redirect via Node 22 `fetch`).
- **Binary download endpoints:**
  - FFmpeg (Windows): `https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip` (redirects to a versioned zip; extract using built-in Windows `tar -xf`, falling back to PowerShell `Expand-Archive` — no extra npm dependency needed). Locate `bin/ffmpeg.exe` dynamically by reusing `findFfmpegBinary()` so versioned folder names are never hardcoded.
  - yt-dlp (Windows): `https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe`
- **Project root resolution (`src/` vs `dist/`):** Resolve `PROJECT_ROOT` by checking `path.basename(__dirname)`: if `'src'` or `'dist'`, use `path.resolve(__dirname, '..')`; otherwise use `__dirname`.
- **Output path behavior:** `outputPath` replaces `testContents` as the default video scan and YouTube download folder. Rendered `.srt` and `_subtitled` outputs stay next to the source video (`video.dir`) so existing workflows don't scatter files across folders.
- **Node.js 22 requirement:** Check Node version in `magictitle.bat` before launching `dist/magictitle.mjs`, printing a clear install message if Node is missing or `< 22`.
- **Config location:** Store user configuration in `%APPDATA%\magictitle\config.json` (fallback `~/.config/magictitle/config.json`) so it remains writable regardless of where the release archive is extracted.

---

## Phase 1 — Persistent Config & Dynamic Paths
- [ ] Add `src/core/userConfig.js` to load/save:
  - `setupCompleted` (`boolean`)
  - `modelsPath` (`string`, default `path.join(PROJECT_ROOT, 'models')`)
  - `outputPath` (`string`, default `path.join(PROJECT_ROOT, 'testContents')`)
  - `ffmpegPath` (`string`, optional — overrides local `ffmpeg/` and system `PATH`)
  - `ytdlpPath` (`string`, optional — overrides local `ytdlp/` and system `PATH`)
  - `geminiApiKey` (`string`)
  - `groqApiKey` (`string`)
- [ ] Update `src/config.js`:
  - Sync loaded config values into `process.env` and `CONFIG` so runtime updates take effect immediately without restarting.
  - Expose getters/helpers for `modelsPath` and `outputPath`.
  - Keep `PROJECT_ROOT` resolving correctly from both `src/` and `dist/`.
- [ ] Replace hardcoded `PROJECT_ROOT/models` and `PROJECT_ROOT/testContents` references in:
  - `src/core/paths.js` (check configured `ffmpegPath` / `ytdlpPath` first, then local folder, then `PATH`)
  - `src/core/modelManager.js`
  - `src/core/whisper.js`
  - `src/core/ffmpeg.js` (fallback for `bd.rnnn`)
  - `src/core/fileScanner.js`
  - `src/core/downloader.js`
  - `src/app.js` (fallback display string)
- [ ] Ensure `modelsPath` and `outputPath` are created via `fs.mkdirSync(..., { recursive: true })` when configured.

---

## Phase 2 — Streaming Downloader & Hugging Face Model Fetcher
- [ ] Add `src/core/modelDownloader.js` (or shared download helper reused for models, FFmpeg, and yt-dlp):
  - `fetchAvailableHfModels()`: calls the HF JSON tree API, filters to Whisper `ggml-*.bin` models, returns `{ fileName, sizeBytes, sizeMb, downloadUrl }`.
  - `downloadFile(url, destPath, { totalBytes, signal, onProgress })`:
    - Streams `res.body.getReader()` directly into `<destPath>.part`.
    - Tracks `receivedBytes / totalBytes` (falling back to `Content-Length`).
    - Throttles `onProgress` callbacks (~150ms) to avoid Ink flicker.
    - Renames `.part` → final path only on success; deletes `.part` on error/abort.
  - `downloadAndExtractFfmpeg(destDir, opts)`: downloads `ffmpeg-release-essentials.zip` via `downloadFile`, extracts via `tar -xf` (fallback: PowerShell `Expand-Archive`), locates `bin/ffmpeg.exe` dynamically via `findFfmpegBinary()`, removes the `.zip`, and returns the binary path.
  - `downloadYtdlp(destDir, opts)`: downloads `yt-dlp.exe` via `downloadFile` into `destDir/yt-dlp.exe` and returns the binary path.
- [ ] Update `src/core/modelManager.js`:
  - Discover *any* `*.bin` file in `modelsPath`, not just the 7 hardcoded `MODEL_PROFILES`.
  - Apply a sensible default fallback profile (threads, beamSize, audioFilter) for downloaded models not listed in `MODEL_PROFILES`.
  - Exclude helper files (`ggml-silero-v6.2.0.bin`, `bd.rnnn`) from the selectable transcription model list.

---

## Phase 3 — First-Time Setup Wizard UI
- [ ] Add `src/ui/SetupWizardView.js`:
  - Trigger automatically when `setupCompleted` is `false`.
  - Allow re-opening later from the Main Menu or via `--setup` CLI flag.
  - Step 1: Configure `modelsPath` (default shown, editable).
  - Step 2: Configure `outputPath` (default shown, editable).
  - Step 3: Configure **FFmpeg** — auto-detect existing binary (saved config, local `ffmpeg/`, or system `PATH`); let user accept detected path, enter a custom path (validated with `fs.existsSync`), or download automatically from `gyan.dev` with `ProgressBar.js`.
  - Step 4: Configure **yt-dlp** — auto-detect existing binary (saved config, local `ytdlp/`, or system `PATH`); let user accept detected path, enter a custom path, download automatically from GitHub Releases with `ProgressBar.js`, or skip (only needed for URL downloads).
  - Step 5: Fetch & display Hugging Face `ggml-*.bin` models in `SelectInput` (with `limit` prop for scrolling) showing exact MB size, plus **`None / Skip`** at the top.
  - Step 6 (if model selected): Download with the existing `src/ui/ProgressBar.js`, supporting cancel/error cleanup.
  - Step 7: Configure API keys using `ink-text-input` with `mask="*"`:
    - **If model skipped (`none`):** require `GROQ_API_KEY` (for zero-install cloud Whisper); `GEMINI_API_KEY` optional.
    - **If model downloaded:** prompt both keys as optional/skippable (needed for Myanmar translation).
  - Step 8: Save config, sync `process.env` and `CONFIG` in memory, transition to Main Menu.
- [ ] Update `src/ui/ModelManagerView.js` error messages to reference the configured `modelsPath`.
- [ ] Wire wizard routing in `src/app.js` and add a Setup/Settings entry in `src/ui/MainMenu.js`.

---

## Phase 4 — `esbuild` Bundle & GitHub Release
- [ ] Install `esbuild` as a `devDependency` and add `"build"` script to `package.json`:
  - Bundle `src/index.js` → `dist/magictitle.mjs` (`--bundle --platform=node --format=esm --target=node22`).
  - Set `--define:process.env.DEV='"false"'` so Ink's devtools branch is stripped.
- [ ] Verify `node dist/magictitle.mjs` resolves companion folders (`whisper-bin-x64/`, `fonts/Padauk/`) relative to the release root, and respects configured `ffmpegPath` / `ytdlpPath`.
- [ ] Package release archive with:
  - `dist/magictitle.mjs`
  - `whisper-bin-x64/`, `fonts/Padauk/` (FFmpeg and yt-dlp no longer need to be bundled, keeping the release zip much smaller)
  - `magictitle.bat` launcher (checks Node.js >= 22, prints clear message if missing/outdated, then runs `node dist/magictitle.mjs`)
  - `README.md` (with Node.js 22 requirement)
- [ ] Publish archive to GitHub Releases.

---

## Phase 5 — Verification
- [ ] **Fresh install test:** remove `%APPDATA%\magictitle\config.json` → wizard launches, creates `modelsPath` and `outputPath`, prompts for FFmpeg/yt-dlp, lists `.bin` models with accurate MB sizes.
- [ ] **Binary setup test:** test both entering an existing `ffmpeg.exe` / `yt-dlp.exe` path and auto-downloading FFmpeg (`.zip` extracted, `bin/ffmpeg.exe` found, `.zip` removed) and `yt-dlp.exe`.
- [ ] **Download test:** select a small model (e.g. `ggml-tiny.en.bin`), verify progress bar updates smoothly and final `.bin` file is valid; abort mid-download and verify `.part` is deleted.
- [ ] **Skip-model test:** select `None / Skip` → confirm `GROQ_API_KEY` is required, and Groq cloud Whisper + translation work immediately without restarting.
- [ ] **Bundle test:** extract release archive to a clean directory (no `node_modules`) and run `node dist/magictitle.mjs`.

---

## Out of Scope / Deferred
- Native `.exe` packaging (Node SEA / `postject`).
- Automatic downloading of `whisper-bin-x64` or `Padauk` fonts (still bundled in the release archive).
- Resumable model downloads (HTTP `Range` headers).
