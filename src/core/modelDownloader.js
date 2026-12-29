import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { findFfmpegBinary, resolvePaths } from './paths.js';
import { getConfigFilePath } from './userConfig.js';

const execFileAsync = promisify(execFile);

export const HF_TREE_API_URL = 'https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/main';
export const HF_RESOLVE_BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
export const FFMPEG_ZIP_URL = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
export const YTDLP_EXE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
export const YTDLP_LATEST_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest';
const YTDLP_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
export const WHISPER_ZIP_URL = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip';

/**
 * Fetches available Whisper ggml-*.bin models from Hugging Face JSON API.
 * Excludes CoreML (.mlmodelc.zip), non-.bin files, and for-tests-* fixtures.
 * @returns {Promise<Array<{ fileName: string, sizeBytes: number, sizeMb: string, downloadUrl: string }>>}
 */
export async function fetchAvailableHfModels() {
  const res = await fetch(HF_TREE_API_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch model list from Hugging Face (HTTP ${res.status}).`);
  }
  const entries = await res.json();
  if (!Array.isArray(entries)) {
    throw new Error('Unexpected response format from Hugging Face API.');
  }

  return entries
    .filter(item =>
      item?.type === 'file' &&
      typeof item.path === 'string' &&
      item.path.endsWith('.bin') &&
      !item.path.startsWith('for-tests-')
    )
    .map(item => {
      const sizeBytes = Number(item.lfs?.size ?? item.size ?? 0);
      const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(1);
      return {
        fileName: item.path,
        sizeBytes,
        sizeMb,
        downloadUrl: `${HF_RESOLVE_BASE_URL}/${encodeURIComponent(item.path)}?download=true`,
      };
    })
    .sort((a, b) => a.sizeBytes - b.sizeBytes);
}

/**
 * Streams a remote file to disk via a `.part` temp file with throttled progress updates.
 * Deletes the `.part` file on error or abort.
 * @param {string} url
 * @param {string} destPath
 * @param {object} [options]
 * @param {number} [options.totalBytes]
 * @param {AbortSignal} [options.signal]
 * @param {function} [options.onProgress] - ({ receivedBytes, totalBytes, percent }) => void
 * @returns {Promise<string>} Final destination path
 */
export async function downloadFile(url, destPath, options = {}) {
  const { totalBytes: knownTotalBytes = 0, signal, onProgress } = options;
  const destDir = path.dirname(destPath);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const partPath = `${destPath}.part`;
  let fileStream = null;

  try {
    const res = await fetch(url, { signal, redirect: 'follow' });
    if (!res.ok) {
      throw new Error(`Download failed (HTTP ${res.status}): ${url}`);
    }
    if (!res.body) {
      throw new Error('Download response has no body.');
    }

    const headerLen = Number(res.headers.get('content-length') || 0);
    const totalBytes = headerLen > 0 ? headerLen : knownTotalBytes;

    fileStream = fs.createWriteStream(partPath);
    const reader = res.body.getReader();
    let receivedBytes = 0;
    let lastEmit = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;

      if (!fileStream.write(value)) {
        await new Promise((resolve, reject) => {
          const onDrain = () => {
            fileStream.off('error', onError);
            resolve();
          };
          const onError = (err) => {
            fileStream.off('drain', onDrain);
            reject(err);
          };
          fileStream.once('drain', onDrain);
          fileStream.once('error', onError);
        });
      }

      if (onProgress) {
        const now = Date.now();
        if (now - lastEmit >= 150) {
          lastEmit = now;
          const percent = totalBytes > 0 ? (receivedBytes / totalBytes) * 100 : 0;
          onProgress({ receivedBytes, totalBytes, percent });
        }
      }
    }

    await new Promise((resolve, reject) => {
      fileStream.end(err => (err ? reject(err) : resolve()));
    });
    fileStream = null;

    fs.renameSync(partPath, destPath);

    if (onProgress) {
      onProgress({ receivedBytes, totalBytes: totalBytes || receivedBytes, percent: 100 });
    }

    return destPath;
  } catch (err) {
    if (fileStream) {
      try { fileStream.destroy(); } catch {}
    }
    if (fs.existsSync(partPath)) {
      try { fs.unlinkSync(partPath); } catch {}
    }
    throw err;
  }
}

/**
 * Checks if a binary name is available on system PATH using `where` (Windows) or `which`.
 * @param {string} binaryName
 * @returns {Promise<string|null>}
 */
export async function detectBinaryOnPath(binaryName) {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const { stdout } = await execFileAsync(cmd, [binaryName], { windowsHide: true });
    const firstLine = stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
    return firstLine && fs.existsSync(firstLine) ? firstLine : null;
  } catch {
    return null;
  }
}

/**
 * Downloads and extracts the FFmpeg essentials zip on Windows.
 * Uses built-in `tar -xf` first, falling back to PowerShell `Expand-Archive`.
 * @param {string} destDir
 * @param {object} [options]
 * @returns {Promise<string>} Path to extracted ffmpeg.exe
 */
export async function downloadAndExtractFfmpeg(destDir, options = {}) {
  const { signal, onProgress, onStatus } = options;
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const zipPath = path.join(destDir, 'ffmpeg-release-essentials.zip');
  try {
    if (onStatus) onStatus('Downloading FFmpeg essentials archive...');
    await downloadFile(FFMPEG_ZIP_URL, zipPath, { signal, onProgress });

    if (onStatus) onStatus('Extracting FFmpeg archive...');
    try {
      await execFileAsync('tar', ['-xf', zipPath, '-C', destDir], { windowsHide: true });
    } catch {
      const escapedZip = zipPath.replace(/'/g, "''");
      const escapedDest = destDir.replace(/'/g, "''");
      await execFileAsync(
        'powershell',
        ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`],
        { windowsHide: true }
      );
    }

    // Search extracted contents dynamically (never hardcode versioned folder name)
    const found = findFfmpegBinaryInDir(destDir) || findFfmpegBinary();
    if (!found || found === 'ffmpeg' || !fs.existsSync(found)) {
      throw new Error('FFmpeg extracted, but ffmpeg.exe could not be located inside the destination folder.');
    }

    return found;
  } finally {
    if (fs.existsSync(zipPath)) {
      try { fs.unlinkSync(zipPath); } catch {}
    }
  }
}

function findFfmpegBinaryInDir(rootDir) {
  if (!fs.existsSync(rootDir)) return null;
  const directBin = path.join(rootDir, 'bin', 'ffmpeg.exe');
  if (fs.existsSync(directBin)) return directBin;
  const directRoot = path.join(rootDir, 'ffmpeg.exe');
  if (fs.existsSync(directRoot)) return directRoot;
  try {
    for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const nestedBin = path.join(rootDir, entry.name, 'bin', 'ffmpeg.exe');
      if (fs.existsSync(nestedBin)) return nestedBin;
      const doubleNested = path.join(rootDir, entry.name, entry.name, 'bin', 'ffmpeg.exe');
      if (fs.existsSync(doubleNested)) return doubleNested;
      const nestedRoot = path.join(rootDir, entry.name, 'ffmpeg.exe');
      if (fs.existsSync(nestedRoot)) return nestedRoot;
    }
  } catch {}
  return null;
}

/**
 * Downloads yt-dlp.exe to destDir.
 * @param {string} destDir
 * @param {object} [options]
 * @returns {Promise<string>} Path to yt-dlp.exe
 */
export async function downloadYtdlp(destDir, options = {}) {
  const destPath = path.join(destDir, 'yt-dlp.exe');
  return downloadFile(YTDLP_EXE_URL, destPath, options);
}

export function getYtdlpCachePath() {
  return path.join(path.dirname(getConfigFilePath()), 'ytdlp-update-cache.json');
}

export function parseYtdlpTagFromLocation(location) {
  if (!location || typeof location !== 'string') return null;
  const match = location.match(/\/releases\/tag\/([^/?#]+)/i);
  return match ? decodeURIComponent(match[1]) : null;
}

export function readYtdlpCache(cachePath = getYtdlpCachePath(), now = Date.now()) {
  if (!fs.existsSync(cachePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
    if (
      parsed &&
      typeof parsed.latestVersion === 'string' &&
      parsed.latestVersion &&
      typeof parsed.checkedAt === 'number' &&
      now >= parsed.checkedAt &&
      now - parsed.checkedAt < YTDLP_CACHE_TTL_MS
    ) {
      return parsed;
    }
  } catch {}
  return null;
}

/**
 * Checks whether a newer yt-dlp release exists using a 12h local cache and a HEAD redirect.
 * Fails open (updateAvailable: false) if offline, timed out, or yt-dlp --version fails.
 * @param {object} [options]
 * @returns {Promise<{ updateAvailable: boolean, currentVersion: string|null, latestVersion: string|null }>}
 */
export async function checkYtdlpUpdate(options = {}) {
  const { ytdlpBin = resolvePaths().ytdlpBin, cachePath = getYtdlpCachePath(), now = Date.now() } = options;

  let currentVersion = null;
  try {
    const { stdout } = await execFileAsync(ytdlpBin, ['--version'], { windowsHide: true, timeout: 5000 });
    currentVersion = stdout.trim() || null;
  } catch {
    return { updateAvailable: false, currentVersion: null, latestVersion: null };
  }
  if (!currentVersion) {
    return { updateAvailable: false, currentVersion: null, latestVersion: null };
  }

  let latestVersion = readYtdlpCache(cachePath, now)?.latestVersion || null;
  if (!latestVersion) {
    try {
      const res = await fetch(YTDLP_LATEST_URL, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      latestVersion = parseYtdlpTagFromLocation(res.headers.get('location'));
      if (latestVersion) {
        const dir = path.dirname(cachePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(cachePath, JSON.stringify({ latestVersion, checkedAt: now }, null, 2), 'utf-8');
      }
    } catch {
      return { updateAvailable: false, currentVersion, latestVersion: null };
    }
  }

  if (!latestVersion) {
    return { updateAvailable: false, currentVersion, latestVersion: null };
  }

  return {
    updateAvailable: currentVersion !== latestVersion,
    currentVersion,
    latestVersion,
  };
}

/**
 * Downloads and extracts the whisper.cpp Windows x64 binary zip (b5454).
 * Uses built-in `tar -xf` first, falling back to PowerShell `Expand-Archive`.
 * @param {string} destDir
 * @param {object} [options]
 * @returns {Promise<string>} Path to extracted whisper-cli.exe (or main.exe)
 */
export async function downloadAndExtractWhisper(destDir, options = {}) {
  const { signal, onProgress, onStatus } = options;
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const zipPath = path.join(destDir, 'whisper-bin-x64.zip');
  try {
    if (onStatus) onStatus('Downloading whisper.cpp b5454 (whisper-bin-x64.zip)...');
    await downloadFile(WHISPER_ZIP_URL, zipPath, { signal, onProgress });

    if (onStatus) onStatus('Extracting whisper.cpp archive...');
    try {
      await execFileAsync('tar', ['-xf', zipPath, '-C', destDir], { windowsHide: true });
    } catch {
      const escapedZip = zipPath.replace(/'/g, "''");
      const escapedDest = destDir.replace(/'/g, "''");
      await execFileAsync(
        'powershell',
        ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`],
        { windowsHide: true }
      );
    }

    const found = findWhisperBinaryInDir(destDir);
    if (!found) {
      throw new Error('Whisper archive extracted, but whisper-cli.exe could not be located.');
    }
    return found;
  } finally {
    if (fs.existsSync(zipPath)) {
      try { fs.unlinkSync(zipPath); } catch {}
    }
  }
}

function findWhisperBinaryInDir(rootDir) {
  if (!fs.existsSync(rootDir)) return null;
  const candidates = [
    path.join(rootDir, 'Release', 'whisper-cli.exe'),
    path.join(rootDir, 'Release', 'main.exe'),
    path.join(rootDir, 'whisper-cli.exe'),
    path.join(rootDir, 'main.exe'),
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
}
