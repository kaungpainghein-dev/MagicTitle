import React, { useState, useEffect, useRef } from 'react';
import { Box, Text, useInput } from 'ink';
import SelectInput from 'ink-select-input';
import TextInput from 'ink-text-input';
import Spinner from 'ink-spinner';
import fs from 'fs';
import path from 'path';

import { PROJECT_ROOT, getModelsPath, getOutputPath, applyRuntimeConfig } from '../config.js';
import { loadUserConfig, saveUserConfig, ensureDirectory } from '../core/userConfig.js';
import { findFfmpegBinary, resolvePaths } from '../core/paths.js';
import { initDefaultActiveModel } from '../core/modelManager.js';
import {
  fetchAvailableHfModels,
  downloadFile,
  downloadAndExtractFfmpeg,
  downloadAndExtractWhisper,
  downloadYtdlp,
  detectBinaryOnPath,
} from '../core/modelDownloader.js';
import { ProgressBar } from './ProgressBar.js';
import { GlowingIndicator, FooterBar } from './GlowingIndicator.js';

function formatBytesMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function LinearModelList({ items, limit = 12, onSelect }) {
  const h = React.createElement;
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    setSelectedIndex(prev => Math.min(prev, Math.max(0, items.length - 1)));
  }, [items.length]);

  useInput((input, key) => {
    if (key.upArrow || input === 'k') {
      setSelectedIndex(i => Math.max(0, i - 1));
    } else if (key.downArrow || input === 'j') {
      setSelectedIndex(i => Math.min(items.length - 1, i + 1));
    } else if (key.return && items[selectedIndex]) {
      onSelect(items[selectedIndex]);
    }
  });

  const windowSize = Math.min(limit, items.length);
  const maxStart = Math.max(0, items.length - windowSize);
  const scrollStart = Math.min(Math.max(0, selectedIndex - Math.floor(windowSize / 2)), maxStart);
  const visible = items.slice(scrollStart, scrollStart + windowSize);

  return h(
    Box,
    { flexDirection: 'column' },
    ...visible.map((item, idx) => {
      const actualIdx = scrollStart + idx;
      const isSelected = actualIdx === selectedIndex;
      const isInstalled = Boolean(item.isInstalled);
      const textColor = isInstalled
        ? (isSelected ? 'greenBright' : 'green')
        : (isSelected ? 'cyanBright' : 'white');
      return h(
        Box,
        { key: item.key, flexDirection: 'row' },
        h(GlowingIndicator, { isSelected }),
        h(Text, { color: textColor, bold: isSelected || isInstalled }, item.label)
      );
    })
  );
}

export function SetupWizardView({ onComplete, onCancel, isRerun = false }) {
  const h = React.createElement;
  const initialCfg = useRef(loadUserConfig()).current;

  const [step, setStep] = useState('modelsPath');
  const [modelsPath, setModelsPath] = useState(initialCfg.modelsPath || getModelsPath());
  const [outputPath, setOutputPath] = useState(initialCfg.outputPath || getOutputPath());
  const [ffmpegPath, setFfmpegPath] = useState(initialCfg.ffmpegPath || '');
  const [ytdlpPath, setYtdlpPath] = useState(initialCfg.ytdlpPath || '');
  const [whisperPath, setWhisperPath] = useState(initialCfg.whisperPath || '');
  const [groqApiKey, setGroqApiKey] = useState(initialCfg.groqApiKey || process.env.GROQ_API_KEY || '');
  const [geminiApiKey, setGeminiApiKey] = useState(initialCfg.geminiApiKey || process.env.GEMINI_API_KEY || '');

  const [detectedFfmpeg, setDetectedFfmpeg] = useState(null);
  const [detectedYtdlp, setDetectedYtdlp] = useState(null);
  const [detectedWhisper, setDetectedWhisper] = useState(null);
  const [customPathInput, setCustomPathInput] = useState('');

  const [hfModels, setHfModels] = useState([]);
  const [hfLoading, setHfLoading] = useState(false);
  const [hfError, setHfError] = useState('');
  const [skippedModel, setSkippedModel] = useState(false);

  const [downloadLabel, setDownloadLabel] = useState('');
  const [downloadStatus, setDownloadStatus] = useState('');
  const [downloadProgress, setDownloadProgress] = useState({ percent: 0, receivedBytes: 0, totalBytes: 0 });
  const [errorMsg, setErrorMsg] = useState('');

  const abortRef = useRef(null);

  const PREV_STEP = {
    outputPath: 'modelsPath',
    ffmpeg: 'outputPath',
    ffmpegCustom: 'ffmpeg',
    ytdlp: 'ffmpeg',
    ytdlpCustom: 'ytdlp',
    whisper: 'ytdlp',
    whisperCustom: 'whisper',
    modelSelect: 'whisper',
    groqKey: 'modelSelect',
    geminiKey: 'groqKey',
  };

  const goBack = () => {
    setErrorMsg('');
    if (PREV_STEP[step]) {
      setStep(PREV_STEP[step]);
      return;
    }
    if (step === 'modelsPath' && isRerun && onCancel) {
      onCancel();
    }
  };

  useInput((input, key) => {
    if (key.escape) {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        return;
      }
      goBack();
    }
  });

  // Detect existing FFmpeg / yt-dlp when entering their steps
  useEffect(() => {
    if (step === 'ffmpeg') {
      let active = true;
      (async () => {
        const local = findFfmpegBinary();
        if (local && local !== 'ffmpeg' && fs.existsSync(local)) {
          if (active) setDetectedFfmpeg(local);
          return;
        }
        const onPath = await detectBinaryOnPath('ffmpeg');
        if (active) setDetectedFfmpeg(onPath);
      })();
      return () => { active = false; };
    }
    if (step === 'ytdlp') {
      let active = true;
      (async () => {
        const { ytdlpBin } = resolvePaths();
        if (ytdlpBin && ytdlpBin !== 'yt-dlp' && fs.existsSync(ytdlpBin)) {
          if (active) setDetectedYtdlp(ytdlpBin);
          return;
        }
        const onPath = await detectBinaryOnPath('yt-dlp');
        if (active) setDetectedYtdlp(onPath);
      })();
      return () => { active = false; };
    }
    if (step === 'whisper') {
      const { whisperBin } = resolvePaths();
      setDetectedWhisper(whisperBin && fs.existsSync(whisperBin) ? whisperBin : null);
      return;
    }
    if (step === 'modelSelect') {
      loadModelsList();
    }
  }, [step]);

  const loadModelsList = async () => {
    setHfLoading(true);
    setHfError('');
    try {
      const list = await fetchAvailableHfModels();
      setHfModels(list);
    } catch (err) {
      setHfError(err.message || 'Failed to load models from Hugging Face.');
    } finally {
      setHfLoading(false);
    }
  };

  const finishSetup = (overrides = {}) => {
    const finalGroq = (overrides.groqApiKey ?? groqApiKey).trim();
    const finalGemini = (overrides.geminiApiKey ?? geminiApiKey).trim();
    const saved = saveUserConfig({
      setupCompleted: true,
      modelsPath: modelsPath.trim(),
      outputPath: outputPath.trim(),
      ...(ffmpegPath ? { ffmpegPath } : {}),
      ...(ytdlpPath ? { ytdlpPath } : {}),
      ...(whisperPath ? { whisperPath } : {}),
      geminiApiKey: finalGemini,
      groqApiKey: finalGroq,
    });
    applyRuntimeConfig(saved);
    initDefaultActiveModel();
    onComplete(saved);
  };

  const handleModelsPathSubmit = (val) => {
    const target = val.trim();
    if (!target) {
      setErrorMsg('Models path cannot be empty.');
      return;
    }
    try {
      ensureDirectory(target);
      setModelsPath(target);
      setErrorMsg('');
      setStep('outputPath');
    } catch (err) {
      setErrorMsg(`Cannot create directory: ${err.message}`);
    }
  };

  const handleOutputPathSubmit = (val) => {
    const target = val.trim();
    if (!target) {
      setErrorMsg('Output path cannot be empty.');
      return;
    }
    try {
      ensureDirectory(target);
      setOutputPath(target);
      setErrorMsg('');
      setStep('ffmpeg');
    } catch (err) {
      setErrorMsg(`Cannot create directory: ${err.message}`);
    }
  };

  const handleFfmpegAction = async (item) => {
    setErrorMsg('');
    if (item.value === 'back') {
      goBack();
      return;
    }
    if (item.value === 'useDetected') {
      setFfmpegPath(detectedFfmpeg);
      setStep('ytdlp');
      return;
    }
    if (item.value === 'custom') {
      setCustomPathInput(ffmpegPath || '');
      setStep('ffmpegCustom');
      return;
    }
    if (item.value === 'skip') {
      setStep('ytdlp');
      return;
    }
    if (item.value === 'download') {
      const controller = new AbortController();
      abortRef.current = controller;
      setDownloadLabel('FFmpeg (gyan.dev essentials)');
      setDownloadStatus('Preparing download...');
      setDownloadProgress({ percent: 0, receivedBytes: 0, totalBytes: 0 });
      setStep('binaryDownload');
      try {
        const destDir = path.join(PROJECT_ROOT, 'ffmpeg');
        const binPath = await downloadAndExtractFfmpeg(destDir, {
          signal: controller.signal,
          onStatus: msg => setDownloadStatus(msg),
          onProgress: p => setDownloadProgress(p),
        });
        setFfmpegPath(binPath);
        setStep('ytdlp');
      } catch (err) {
        setErrorMsg(err.name === 'AbortError' ? 'Download cancelled.' : `FFmpeg setup failed: ${err.message}`);
        setStep('ffmpeg');
      } finally {
        abortRef.current = null;
      }
    }
  };

  const handleFfmpegCustomSubmit = (val) => {
    const target = val.trim().replace(/^"(.*)"$/, '$1');
    if (!target || !fs.existsSync(target)) {
      setErrorMsg(`File not found: ${target}`);
      return;
    }
    setFfmpegPath(target);
    setErrorMsg('');
    setStep('ytdlp');
  };

  const handleYtdlpAction = async (item) => {
    setErrorMsg('');
    if (item.value === 'back') {
      goBack();
      return;
    }
    if (item.value === 'useDetected') {
      setYtdlpPath(detectedYtdlp);
      setStep('whisper');
      return;
    }
    if (item.value === 'custom') {
      setCustomPathInput(ytdlpPath || '');
      setStep('ytdlpCustom');
      return;
    }
    if (item.value === 'skip') {
      setStep('whisper');
      return;
    }
    if (item.value === 'download') {
      const controller = new AbortController();
      abortRef.current = controller;
      setDownloadLabel('yt-dlp (latest release)');
      setDownloadStatus('Downloading yt-dlp.exe...');
      setDownloadProgress({ percent: 0, receivedBytes: 0, totalBytes: 0 });
      setStep('binaryDownload');
      try {
        const destDir = path.join(PROJECT_ROOT, 'ytdlp');
        const binPath = await downloadYtdlp(destDir, {
          signal: controller.signal,
          onProgress: p => setDownloadProgress(p),
        });
        setYtdlpPath(binPath);
        setStep('whisper');
      } catch (err) {
        setErrorMsg(err.name === 'AbortError' ? 'Download cancelled.' : `yt-dlp download failed: ${err.message}`);
        setStep('ytdlp');
      } finally {
        abortRef.current = null;
      }
    }
  };

  const handleYtdlpCustomSubmit = (val) => {
    const target = val.trim().replace(/^"(.*)"$/, '$1');
    if (!target || !fs.existsSync(target)) {
      setErrorMsg(`File not found: ${target}`);
      return;
    }
    setYtdlpPath(target);
    setErrorMsg('');
    setStep('whisper');
  };

  const handleWhisperAction = async (item) => {
    setErrorMsg('');
    if (item.value === 'back') {
      goBack();
      return;
    }
    if (item.value === 'useDetected') {
      setWhisperPath(detectedWhisper);
      setStep('modelSelect');
      return;
    }
    if (item.value === 'custom') {
      setCustomPathInput(whisperPath || '');
      setStep('whisperCustom');
      return;
    }
    if (item.value === 'skip') {
      setStep('modelSelect');
      return;
    }
    if (item.value === 'download') {
      const controller = new AbortController();
      abortRef.current = controller;
      setDownloadLabel('whisper.cpp b5454 (Windows x64)');
      setDownloadStatus('Preparing download...');
      setDownloadProgress({ percent: 0, receivedBytes: 0, totalBytes: 0 });
      setStep('binaryDownload');
      try {
        const destDir = path.join(PROJECT_ROOT, 'whisper-bin-x64');
        const binPath = await downloadAndExtractWhisper(destDir, {
          signal: controller.signal,
          onStatus: msg => setDownloadStatus(msg),
          onProgress: p => setDownloadProgress(p),
        });
        setWhisperPath(binPath);
        setStep('modelSelect');
      } catch (err) {
        setErrorMsg(err.name === 'AbortError' ? 'Download cancelled.' : `Whisper setup failed: ${err.message}`);
        setStep('whisper');
      } finally {
        abortRef.current = null;
      }
    }
  };

  const handleWhisperCustomSubmit = (val) => {
    const target = val.trim().replace(/^"(.*)"$/, '$1');
    if (!target || !fs.existsSync(target)) {
      setErrorMsg(`File not found: ${target}`);
      return;
    }
    setWhisperPath(target);
    setErrorMsg('');
    setStep('modelSelect');
  };

  const handleModelSelect = async (item) => {
    setErrorMsg('');
    if (item.value === 'back') {
      goBack();
      return;
    }
    if (item.value === 'retry') {
      loadModelsList();
      return;
    }
    if (item.value === 'none') {
      setSkippedModel(true);
      setStep('groqKey');
      return;
    }

    const model = item.value;
    const destPath = path.join(modelsPath, model.fileName);
    if (fs.existsSync(destPath)) {
      setSkippedModel(false);
      setStep('groqKey');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setDownloadLabel(`${model.fileName} (${model.sizeMb} MB)`);
    setDownloadStatus(`Downloading to ${destPath}`);
    setDownloadProgress({ percent: 0, receivedBytes: 0, totalBytes: model.sizeBytes });
    setStep('modelDownload');

    try {
      await downloadFile(model.downloadUrl, destPath, {
        totalBytes: model.sizeBytes,
        signal: controller.signal,
        onProgress: p => setDownloadProgress(p),
      });
      setSkippedModel(false);
      setStep('groqKey');
    } catch (err) {
      setErrorMsg(err.name === 'AbortError' ? 'Model download cancelled.' : `Download failed: ${err.message}`);
      setStep('modelSelect');
    } finally {
      abortRef.current = null;
    }
  };

  const handleGroqKeySubmit = (val) => {
    const trimmed = val.trim();
    if (skippedModel && !trimmed) {
      setErrorMsg('GROQ_API_KEY is required when no local Whisper model is downloaded.');
      return;
    }
    setGroqApiKey(trimmed);
    setErrorMsg('');
    setStep('geminiKey');
  };

  const handleGeminiKeySubmit = (val) => {
    const trimmed = val.trim();
    setGeminiApiKey(trimmed);
    setErrorMsg('');
    finishSetup({ geminiApiKey: trimmed });
  };

  const renderError = () =>
    errorMsg
      ? h(Box, { marginTop: 1 }, h(Text, { color: 'redBright' }, `✖ ${errorMsg}`))
      : null;

  const renderCard = (title, body, hints) =>
    h(
      Box,
      { flexDirection: 'column' },
      h(
        Box,
        { flexDirection: 'column', borderStyle: 'round', borderColor: 'cyan', padding: 1 },
        h(Text, { bold: true, color: 'cyanBright' }, title),
        h(Box, { marginTop: 1, flexDirection: 'column' }, body),
        renderError()
      ),
      h(FooterBar, { hints })
    );

  if (step === 'modelsPath') {
    return renderCard(
      'First-Time Setup [1/7] — Models Folder',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'Where should Whisper model files (.bin) be stored?'),
        h(
          Box,
          { marginTop: 1 },
          h(Text, { color: 'yellowBright' }, 'Path: '),
          h(TextInput, { value: modelsPath, onChange: setModelsPath, onSubmit: handleModelsPathSubmit })
        )
      ),
      isRerun ? '[ENTER] Save & Continue  •  [ESC] Cancel' : '[ENTER] Confirm & Continue'
    );
  }

  if (step === 'outputPath') {
    return renderCard(
      'First-Time Setup [2/7] — Default Output / Workspace Folder',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'Default folder for downloaded videos and scanning media files:'),
        h(
          Box,
          { marginTop: 1 },
          h(Text, { color: 'yellowBright' }, 'Path: '),
          h(TextInput, { value: outputPath, onChange: setOutputPath, onSubmit: handleOutputPathSubmit })
        )
      ),
      '[ENTER] Confirm & Continue  •  [ESC] Back'
    );
  }

  if (step === 'ffmpeg') {
    const items = [
      ...(detectedFfmpeg ? [{ key: 'ff_use', label: `Use detected: ${detectedFfmpeg}`, value: 'useDetected' }] : []),
      { key: 'ff_dl', label: 'Download FFmpeg automatically (gyan.dev essentials)', value: 'download' },
      { key: 'ff_custom', label: 'Enter custom ffmpeg.exe path', value: 'custom' },
      { key: 'ff_skip', label: 'Skip for now (configure later)', value: 'skip' },
      { key: 'ff_back', label: '← Back', value: 'back' },
    ];
    return renderCard(
      'First-Time Setup [3/7] — FFmpeg Binary',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'FFmpeg is required for audio extraction and subtitle rendering.'),
        detectedFfmpeg
          ? h(Text, { color: 'greenBright' }, `✓ Found on system: ${detectedFfmpeg}`)
          : h(Text, { color: 'yellow' }, 'No local FFmpeg binary detected.'),
        h(Box, { marginTop: 1 }, h(SelectInput, { items, indicatorComponent: GlowingIndicator, onSelect: handleFfmpegAction }))
      ),
      '[↑/↓] Navigate  •  [ENTER] Select  •  [ESC] Back'
    );
  }

  if (step === 'ffmpegCustom') {
    return renderCard(
      'First-Time Setup [3/7] — Custom FFmpeg Path',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'Enter full path to ffmpeg.exe:'),
        h(
          Box,
          { marginTop: 1 },
          h(Text, { color: 'yellowBright' }, 'Path: '),
          h(TextInput, { value: customPathInput, onChange: setCustomPathInput, onSubmit: handleFfmpegCustomSubmit })
        )
      ),
      '[ENTER] Validate & Continue  •  [ESC] Back'
    );
  }

  if (step === 'ytdlp') {
    const items = [
      ...(detectedYtdlp ? [{ key: 'yt_use', label: `Use detected: ${detectedYtdlp}`, value: 'useDetected' }] : []),
      { key: 'yt_dl', label: 'Download yt-dlp.exe automatically (GitHub Releases)', value: 'download' },
      { key: 'yt_custom', label: 'Enter custom yt-dlp.exe path', value: 'custom' },
      { key: 'yt_skip', label: 'Skip (only needed for URL video downloads)', value: 'skip' },
      { key: 'yt_back', label: '← Back', value: 'back' },
    ];
    return renderCard(
      'First-Time Setup [4/7] — yt-dlp Binary',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'yt-dlp is optional and used for downloading videos from URLs.'),
        detectedYtdlp
          ? h(Text, { color: 'greenBright' }, `✓ Found on system: ${detectedYtdlp}`)
          : h(Text, { color: 'yellow' }, 'No local yt-dlp binary detected.'),
        h(Box, { marginTop: 1 }, h(SelectInput, { items, indicatorComponent: GlowingIndicator, onSelect: handleYtdlpAction }))
      ),
      '[↑/↓] Navigate  •  [ENTER] Select  •  [ESC] Back'
    );
  }

  if (step === 'ytdlpCustom') {
    return renderCard(
      'First-Time Setup [4/7] — Custom yt-dlp Path',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'Enter full path to yt-dlp.exe:'),
        h(
          Box,
          { marginTop: 1 },
          h(Text, { color: 'yellowBright' }, 'Path: '),
          h(TextInput, { value: customPathInput, onChange: setCustomPathInput, onSubmit: handleYtdlpCustomSubmit })
        )
      ),
      '[ENTER] Validate & Continue  •  [ESC] Back'
    );
  }

  if (step === 'whisper') {
    const items = [
      ...(detectedWhisper ? [{ key: 'wh_use', label: `Use detected: ${detectedWhisper}`, value: 'useDetected' }] : []),
      { key: 'wh_dl', label: 'Download whisper.cpp b5454 automatically (8.5 MB)', value: 'download' },
      { key: 'wh_custom', label: 'Enter custom whisper-cli.exe path', value: 'custom' },
      { key: 'wh_skip', label: 'Skip (use Groq Cloud Whisper only)', value: 'skip' },
      { key: 'wh_back', label: '← Back', value: 'back' },
    ];
    return renderCard(
      'First-Time Setup [5/7] — Whisper Engine (whisper.cpp)',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'Required for local offline transcription. Skip if using Groq Cloud Whisper.'),
        detectedWhisper
          ? h(Text, { color: 'greenBright' }, `✓ Found: ${detectedWhisper}`)
          : h(Text, { color: 'yellow' }, 'No local whisper-cli.exe detected.'),
        h(Box, { marginTop: 1 }, h(SelectInput, { items, indicatorComponent: GlowingIndicator, onSelect: handleWhisperAction }))
      ),
      '[↑/↓] Navigate  •  [ENTER] Select  •  [ESC] Back'
    );
  }

  if (step === 'whisperCustom') {
    return renderCard(
      'First-Time Setup [5/7] — Custom Whisper Engine Path',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'Enter full path to whisper-cli.exe (or main.exe):'),
        h(
          Box,
          { marginTop: 1 },
          h(Text, { color: 'yellowBright' }, 'Path: '),
          h(TextInput, { value: customPathInput, onChange: setCustomPathInput, onSubmit: handleWhisperCustomSubmit })
        )
      ),
      '[ENTER] Validate & Continue  •  [ESC] Back'
    );
  }

  if (step === 'binaryDownload' || step === 'modelDownload') {
    const { percent, receivedBytes, totalBytes } = downloadProgress;
    return renderCard(
      `Downloading — ${downloadLabel}`,
      h(
        Box,
        { flexDirection: 'column' },
        downloadStatus ? h(Text, { color: 'gray' }, downloadStatus) : null,
        h(Box, { marginTop: 1 }, h(ProgressBar, { percent, width: 34 })),
        h(
          Box,
          { marginTop: 0 },
          h(
            Text,
            { color: 'white' },
            totalBytes > 0
              ? `${formatBytesMb(receivedBytes)} / ${formatBytesMb(totalBytes)}`
              : `${formatBytesMb(receivedBytes)} downloaded`
          )
        )
      ),
      '[ESC] Cancel Download'
    );
  }

  if (step === 'modelSelect') {
    if (hfLoading) {
      return renderCard(
        'First-Time Setup [6/7] — Whisper Model',
        h(
          Box,
          { flexDirection: 'row' },
          h(Text, { color: 'cyanBright' }, h(Spinner, { type: 'dots' })),
          h(Text, { color: 'white' }, ' Fetching available models from Hugging Face (ggerganov/whisper.cpp)...')
        ),
        'Loading...'
      );
    }

    const items = [
      { key: 'mod_none', label: 'None / Skip (use Groq Cloud Whisper instead)', value: 'none' },
      ...(hfError ? [{ key: 'mod_retry', label: '↻ Retry loading models from Hugging Face', value: 'retry' }] : []),
      ...hfModels.map(m => {
        const exists = fs.existsSync(path.join(modelsPath, m.fileName));
        return {
          key: `hf_${m.fileName}`,
          label: `${m.fileName} (${m.sizeMb} MB)${exists ? ' [INSTALLED]' : ''}`,
          value: m,
          isInstalled: exists,
        };
      }),
      { key: 'mod_back', label: '← Back', value: 'back' },
    ];

    return renderCard(
      'First-Time Setup [6/7] — Select Whisper Model to Download',
      h(
        Box,
        { flexDirection: 'column' },
        hfError ? h(Text, { color: 'yellow' }, `⚠ ${hfError}`) : h(Text, { color: 'gray' }, `Models folder: ${modelsPath}`),
        h(
          Box,
          { marginTop: 1 },
          h(LinearModelList, { items, limit: 12, onSelect: handleModelSelect })
        )
      ),
      '[↑/↓] Navigate  •  [ENTER] Download / Skip  •  [ESC] Back'
    );
  }

  if (step === 'groqKey') {
    return renderCard(
      `First-Time Setup [7/7] — Groq API Key (${skippedModel ? 'REQUIRED' : 'Optional'})`,
      h(
        Box,
        { flexDirection: 'column' },
        h(
          Text,
          { color: skippedModel ? 'yellowBright' : 'white' },
          skippedModel
            ? 'You skipped local model download. Enter GROQ_API_KEY for fast zero-install cloud Whisper:'
            : 'Optional: Enter GROQ_API_KEY for cloud Whisper or Myanmar translation (press Enter to skip):'
        ),
        h(
          Box,
          { marginTop: 1 },
          h(Text, { color: 'yellowBright' }, 'GROQ_API_KEY: '),
          h(TextInput, { value: groqApiKey, onChange: setGroqApiKey, onSubmit: handleGroqKeySubmit, mask: '*' })
        )
      ),
      skippedModel ? '[ENTER] Save & Continue (required)  •  [ESC] Back' : '[ENTER] Save or Skip  •  [ESC] Back'
    );
  }

  if (step === 'geminiKey') {
    return renderCard(
      'First-Time Setup [7/7] — Gemini API Key (Optional)',
      h(
        Box,
        { flexDirection: 'column' },
        h(Text, { color: 'white' }, 'Optional: Enter GEMINI_API_KEY for Myanmar subtitle translation (press Enter to skip):'),
        h(
          Box,
          { marginTop: 1 },
          h(Text, { color: 'yellowBright' }, 'GEMINI_API_KEY: '),
          h(TextInput, { value: geminiApiKey, onChange: setGeminiApiKey, onSubmit: handleGeminiKeySubmit, mask: '*' })
        )
      ),
      '[ENTER] Finish Setup  •  [ESC] Back'
    );
  }

  return null;
}
