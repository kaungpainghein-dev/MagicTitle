import React, { useState } from 'react';
import { Box, Text } from 'ink';
import SelectInput from 'ink-select-input';
import fs from 'fs';
import path from 'path';
import { scanDirectoryForVideos, deleteSubtitleFiles } from '../core/fileScanner.js';
import { GlowingIndicator, GlowingItem, VideoPickerItem, FooterBar } from './GlowingIndicator.js';
import { UrlDownloadView } from './UrlDownloadView.js';

function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return '0 MB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

export function FileManagerView({ onSelectVideoForWorkflow, onViewSrt, onBack }) {
  const [videos, setVideos] = useState(() => scanDirectoryForVideos());
  const [selectedVideo, setSelectedVideo] = useState(null);
  const [highlightedVideo, setHighlightedVideo] = useState(() => (videos.length > 0 ? videos[0] : null));
  const [isDownloadingUrl, setIsDownloadingUrl] = useState(false);
  const [message, setMessage] = useState('');

  const h = React.createElement;

  const refreshList = (newSelected = null) => {
    const list = scanDirectoryForVideos();
    setVideos(list);
    if (newSelected) {
      setHighlightedVideo(newSelected);
      setSelectedVideo(newSelected);
    } else if (list.length > 0) {
      setHighlightedVideo(list[0]);
    }
  };

  // If in URL download mode
  if (isDownloadingUrl) {
    return h(UrlDownloadView, {
      onVideoReady: downloadedVideo => {
        setIsDownloadingUrl(false);
        setMessage(`Successfully downloaded: ${downloadedVideo.fileName}`);
        refreshList(downloadedVideo);
      },
      onBack: () => setIsDownloadingUrl(false),
    });
  }

  // If a video has been selected from the list, show the action submenu
  if (selectedVideo) {
    const actionItems = [
      {
        key: 'act_magic',
        label: `Process with Magic Mode`,
        value: 'magic',
      },
      {
        key: 'act_manual',
        label: `Process with Manual Planner`,
        value: 'manual',
      },
    ];

    if (selectedVideo.hasEnSrt) {
      actionItems.push({
        key: 'act_view_en',
        label: 'Preview English Subtitles',
        value: 'view_en',
      });
    }

    if (selectedVideo.hasMySrt) {
      actionItems.push({
        key: 'act_view_my',
        label: 'Preview Myanmar Subtitles',
        value: 'view_my',
      });
    }

    if (selectedVideo.hasEnSrt || selectedVideo.hasMySrt) {
      actionItems.push({
        key: 'act_delete',
        label: 'Delete Subtitle Files',
        value: 'delete',
      });
    }

    actionItems.push({
      key: 'act_back_list',
      label: `Back to Video List`,
      value: 'back_list',
    });

    const handleActionSelect = item => {
      if (item.value === 'magic') {
        onSelectVideoForWorkflow(selectedVideo, 'magic');
      } else if (item.value === 'manual') {
        onSelectVideoForWorkflow(selectedVideo, 'manual');
      } else if (item.value === 'view_en') {
        onViewSrt(selectedVideo.enSrtPath);
      } else if (item.value === 'view_my') {
        onViewSrt(selectedVideo.mySrtPath);
      } else if (item.value === 'delete') {
        const deleted = deleteSubtitleFiles(selectedVideo);
        setMessage(`Deleted: ${deleted.length} subtitle file(s).`);
        refreshList();
        setSelectedVideo(null);
      } else if (item.value === 'back_list') {
        setSelectedVideo(null);
        setMessage('');
      }
    };

    return h(
      Box,
      { flexDirection: 'column' },
      h(
        Box,
        { flexDirection: 'column', borderStyle: 'round', borderColor: 'cyan', padding: 1 },
        h(Text, { bold: true, color: 'white', marginBottom: 1 }, `Selected Video: ${selectedVideo.fileName}`),
        (selectedVideo.hasEnSrt || selectedVideo.hasMySrt || selectedVideo.hasOutputVideo)
          ? h(
              Box,
              { flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, marginBottom: 1 },
              selectedVideo.hasEnSrt ? h(Text, { color: 'greenBright', bold: true }, '[EN]') : null,
              selectedVideo.hasMySrt ? h(Text, { color: 'magentaBright', bold: true }, '[MY]') : null,
              selectedVideo.hasOutputVideo ? h(Text, { color: 'cyanBright', bold: true }, '[SUBTITLED]') : null
            )
          : null,
        h(SelectInput, { items: actionItems, indicatorComponent: GlowingIndicator, itemComponent: GlowingItem, onSelect: handleActionSelect })
      ),
      h(FooterBar, { hints: '[↑/↓] Navigate  •  [ENTER] Execute Action  •  [ESC/Back] Video List' })
    );
  }

  // Primary video list
  const listItems = [
    {
      key: 'action_download_url',
      label: 'Download Video from URL',
      value: 'download_url',
    },
    ...videos.map((v, i) => ({
      key: `video_${v.fileName}_${v.safeId || i}`,
      label: v.fileName,
      value: v,
    })),
    {
      key: 'action_refresh',
      label: 'Refresh File List',
      value: 'refresh',
    },
    {
      key: 'action_back',
      label: 'Back to Main Menu',
      value: 'back',
    },
  ];

  const handleVideoSelect = item => {
    if (item.value === 'back') {
      onBack();
    } else if (item.value === 'refresh') {
      refreshList();
    } else if (item.value === 'download_url') {
      setIsDownloadingUrl(true);
    } else {
      setSelectedVideo(item.value);
    }
  };

  // Compute live inspector metadata for currently highlighted item
  let infoLine = null;
  if (highlightedVideo && typeof highlightedVideo === 'object' && highlightedVideo.fullPath) {
    let fileSizeStr = '';
    try {
      const stats = fs.statSync(highlightedVideo.fullPath);
      fileSizeStr = formatFileSize(stats.size);
    } catch {}

    let statusDesc = 'Raw Video (Needs Whisper Transcription)';
    if (highlightedVideo.hasEnSrt && highlightedVideo.hasMySrt && highlightedVideo.hasOutputVideo) {
      statusDesc = 'Fully Subtitled & Rendered';
    } else if (highlightedVideo.hasEnSrt && highlightedVideo.hasMySrt) {
      statusDesc = 'Subtitles Ready (Render Pending)';
    } else if (highlightedVideo.hasEnSrt) {
      statusDesc = 'English Ready (Needs Myanmar Translation)';
    }

    infoLine = `${highlightedVideo.fileName} • ${fileSizeStr} • ${statusDesc}`;
  }

  return h(
    Box,
    { flexDirection: 'column' },
    h(
      Box,
      { flexDirection: 'column', borderStyle: 'round', borderColor: 'cyan', padding: 1 },
      h(Text, { bold: true, color: 'cyan', marginBottom: 1 }, 'File Manager & Subtitle Status Dashboard:'),
      message ? h(Text, { color: 'yellowBright', marginBottom: 1 }, message) : null,
      h(SelectInput, {
        items: listItems,
        indicatorComponent: GlowingIndicator,
        itemComponent: VideoPickerItem,
        onHighlight: item => {
          if (item?.value && typeof item.value === 'object') {
            setHighlightedVideo(item.value);
          }
        },
        onSelect: handleVideoSelect,
      }),
      infoLine
        ? h(
            Box,
            { marginTop: 1, borderStyle: 'single', borderColor: 'gray', paddingX: 1 },
            h(Text, { color: 'cyanBright', bold: true }, 'Selected: '),
            h(Text, { color: 'white' }, infoLine)
          )
        : null
    ),
    h(FooterBar, { hints: '[↑/↓] Browse Files  •  [ENTER] Inspect Video / Download  •  [Ctrl+C] Quit' })
  );
}
