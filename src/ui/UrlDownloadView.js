import React, { useState } from 'react';
import { Box, Text, useInput } from 'ink';
import SelectInput from 'ink-select-input';
import TextInput from 'ink-text-input';
import Spinner from 'ink-spinner';
import path from 'path';
import { PROJECT_ROOT } from '../config.js';
import { validateVideoUrl, downloadVideo } from '../core/downloader.js';
import { resolvePaths } from '../core/paths.js';
import { saveUserConfig } from '../core/userConfig.js';
import { checkYtdlpUpdate, downloadYtdlp } from '../core/modelDownloader.js';
import { ProgressBar } from './ProgressBar.js';
import { GlowingIndicator, FooterBar } from './GlowingIndicator.js';

function formatBytesMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UrlDownloadView({ onVideoReady, onBack }) {
  const [url, setUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [phase, setPhase] = useState('input');
  const [pendingUrl, setPendingUrl] = useState('');
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateProgress, setUpdateProgress] = useState({ percent: 0, receivedBytes: 0, totalBytes: 0 });
  const [progressData, setProgressData] = useState({
    percent: 0,
    speed: '',
    eta: '',
    totalSize: '',
    statusText: '',
  });
  const [latestLog, setLatestLog] = useState('');

  const h = React.createElement;

  useInput((input, key) => {
    if (!key.escape) return;
    if (phase === 'input') {
      onBack();
    } else if (phase === 'updatePrompt') {
      setErrorMsg('');
      setPhase('input');
    }
  });

  const startDownload = async targetUrl => {
    setErrorMsg('');
    setPhase('downloading');
    setProgressData({
      percent: 0,
      speed: '',
      eta: '',
      totalSize: '',
      statusText: 'Initializing yt-dlp...',
    });
    setLatestLog('Connecting to video host...');

    try {
      const videoEntry = await downloadVideo(targetUrl, {
        onProgress: prog => {
          setProgressData(prog);
        },
        onLog: logMsg => {
          setLatestLog(logMsg);
        },
      });

      // Brief delay on 100% to let the user see completion before continuing
      setTimeout(() => {
        onVideoReady(videoEntry);
      }, 500);
    } catch (err) {
      setPhase('input');
      setErrorMsg(err.message || 'Download failed.');
    }
  };

  const handleSubmit = async rawValue => {
    if (phase !== 'input') return;
    setErrorMsg('');

    const validation = validateVideoUrl(rawValue);
    if (!validation.isValid) {
      setErrorMsg(validation.error);
      return;
    }

    setPendingUrl(validation.sanitizedUrl);
    setPhase('checking');
    const info = await checkYtdlpUpdate();
    if (info.updateAvailable) {
      setUpdateInfo(info);
      setPhase('updatePrompt');
      return;
    }

    await startDownload(validation.sanitizedUrl);
  };

  const handleUpdateChoice = async item => {
    setErrorMsg('');
    if (item.value === 'skip') {
      await startDownload(pendingUrl);
      return;
    }

    setPhase('updating');
    setUpdateProgress({ percent: 0, receivedBytes: 0, totalBytes: 0 });
    try {
      const currentBin = resolvePaths().ytdlpBin;
      const newBin = await downloadYtdlp(path.join(PROJECT_ROOT, 'ytdlp'), {
        onProgress: prog => setUpdateProgress(prog),
      });
      if (path.resolve(currentBin) !== path.resolve(newBin)) {
        saveUserConfig({ ytdlpPath: newBin });
      }
      await startDownload(pendingUrl);
    } catch (err) {
      setPhase('updatePrompt');
      setErrorMsg(`yt-dlp update failed: ${err.message}`);
    }
  };

  if (phase === 'checking') {
    return h(
      Box,
      { flexDirection: 'column' },
      h(
        Box,
        { flexDirection: 'column', borderStyle: 'round', borderColor: 'cyan', padding: 1 },
        h(
          Box,
          null,
          h(Text, { color: 'cyanBright' }, h(Spinner, { type: 'dots' })),
          h(Text, { bold: true, color: 'cyan', marginLeft: 1 }, 'Checking yt-dlp version...')
        )
      ),
      h(FooterBar, { hints: 'Checking for yt-dlp updates (cached for 12 hours)...' })
    );
  }

  if (phase === 'updatePrompt' && updateInfo) {
    const items = [
      { key: 'yt_update', label: 'Update yt-dlp & Download', value: 'update' },
      { key: 'yt_skip', label: 'Skip & Download anyway', value: 'skip' },
    ];
    return h(
      Box,
      { flexDirection: 'column' },
      h(
        Box,
        { flexDirection: 'column', borderStyle: 'round', borderColor: 'yellow', padding: 1 },
        h(Text, { bold: true, color: 'yellowBright', marginBottom: 1 }, 'yt-dlp Update Available'),
        h(
          Text,
          { color: 'white', marginBottom: 1 },
          `Installed: ${updateInfo.currentVersion}  →  Latest: ${updateInfo.latestVersion}`
        ),
        h(SelectInput, {
          items,
          indicatorComponent: GlowingIndicator,
          onSelect: handleUpdateChoice,
        }),
        errorMsg
          ? h(
              Box,
              { marginTop: 1 },
              h(Text, { color: 'redBright', bold: true }, '[ERROR] '),
              h(Text, { color: 'red' }, errorMsg)
            )
          : null
      ),
      h(FooterBar, { hints: '[↑/↓] Navigate  •  [ENTER] Select  •  [ESC] Cancel' })
    );
  }

  if (phase === 'updating') {
    const { percent, receivedBytes, totalBytes } = updateProgress;
    return h(
      Box,
      { flexDirection: 'column' },
      h(
        Box,
        { flexDirection: 'column', borderStyle: 'round', borderColor: 'cyan', padding: 1 },
        h(
          Box,
          { marginBottom: 1 },
          h(Text, { color: 'cyanBright' }, h(Spinner, { type: 'dots' })),
          h(Text, { bold: true, color: 'cyan', marginLeft: 1 }, 'Updating yt-dlp.exe...')
        ),
        h(Box, { marginBottom: 1 }, h(ProgressBar, { percent, width: 34, color: 'cyanBright' })),
        h(
          Text,
          { color: 'white' },
          totalBytes > 0
            ? `${formatBytesMb(receivedBytes)} / ${formatBytesMb(totalBytes)}`
            : `${formatBytesMb(receivedBytes)} downloaded`
        )
      ),
      h(FooterBar, { hints: 'Downloading latest yt-dlp.exe... Video download will start automatically.' })
    );
  }

  if (phase === 'downloading') {
    return h(
      Box,
      { flexDirection: 'column' },
      h(
        Box,
        { flexDirection: 'column', borderStyle: 'round', borderColor: 'cyan', padding: 1 },
        h(
          Box,
          { marginBottom: 1 },
          h(Text, { color: 'cyanBright' }, h(Spinner, { type: 'dots' })),
          h(Text, { bold: true, color: 'cyan', marginLeft: 1 }, 'Downloading Video with yt-dlp...')
        ),
        h(
          Box,
          { marginBottom: 1 },
          h(ProgressBar, { percent: progressData.percent, width: 34, color: 'cyanBright' })
        ),
        progressData.speed || progressData.eta || progressData.totalSize
          ? h(
              Box,
              { marginBottom: 1 },
              progressData.totalSize ? h(Text, { color: 'white' }, `Size: ${progressData.totalSize}  •  `) : null,
              progressData.speed ? h(Text, { color: 'greenBright' }, `Speed: ${progressData.speed}  •  `) : null,
              progressData.eta ? h(Text, { color: 'yellowBright' }, `ETA: ${progressData.eta}`) : null
            )
          : null,
        latestLog
          ? h(
              Box,
              null,
              h(Text, { color: 'gray' }, '> '),
              h(Text, { color: 'gray' }, latestLog)
            )
          : null
      ),
      h(FooterBar, { hints: 'Downloading in progress... Please wait while yt-dlp fetches and merges streams.' })
    );
  }

  return h(
    Box,
    { flexDirection: 'column' },
    h(
      Box,
      { flexDirection: 'column', borderStyle: 'round', borderColor: 'cyan', padding: 1 },
      h(Text, { bold: true, color: 'cyan', marginBottom: 1 }, 'Download Target Video from URL:'),
      h(
        Text,
        { color: 'white', marginBottom: 1 },
        'Paste YouTube, TikTok, Facebook, Twitter/X, or any direct video link:'
      ),
      h(
        Box,
        { borderStyle: 'single', borderColor: 'gray', paddingX: 1, marginBottom: errorMsg ? 1 : 0 },
        h(Text, { color: 'cyanBright', bold: true }, '> '),
        h(TextInput, {
          value: url,
          onChange: setUrl,
          onSubmit: handleSubmit,
          placeholder: 'https://www.youtube.com/watch?v=...',
        })
      ),
      errorMsg
        ? h(
            Box,
            { marginTop: 1 },
            h(Text, { color: 'redBright', bold: true }, '[ERROR] '),
            h(Text, { color: 'red' }, errorMsg)
          )
        : null
    ),
    h(FooterBar, { hints: '[ENTER] Validate & Download  •  [ESC] Cancel / Return' })
  );
}
