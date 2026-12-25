import React from 'react';
import { Box, Text } from 'ink';
import path from 'path';
import gradient from 'gradient-string';
import { resolvePaths } from '../core/paths.js';
import { CONFIG } from '../config.js';
import { getActiveModel, isModelActive } from '../core/modelManager.js';

const geminiGradient = gradient(['#4FACFE', '#00F2FE', '#6B5B95', '#B06AB3']);

const LOGO_LINES = [
  '      ▄       ',
  '    ▄███▄     ',
  ' ▄▄███████▄▄  ',
  '  ▐█ ▀ ▀ █▌   ',
  ' ▄█▀█████▀█▄  ',
  ' ▀  ▄███▄  ▀  ',
];

const TITLE_FULL = [
  '███╗   ███╗ █████╗  ██████╗ ██╗ ██████╗████████╗██╗████████╗██╗     ███████╗',
  '████╗ ████║██╔══██╗██╔════╝ ██║██╔════╝╚══██╔══╝██║╚══██╔══╝██║     ██╔════╝',
  '██╔████╔██║███████║██║  ███╗██║██║        ██║   ██║   ██║   ██║     █████╗  ',
  '██║╚██╔╝██║██╔══██║██║   ██║██║██║        ██║   ██║   ██║   ██║     ██╔══╝  ',
  '██║ ╚═╝ ██║██║  ██║╚██████╔╝██║╚██████╗   ██║   ██║   ██║   ███████╗███████╗',
  '╚═╝     ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝ ╚═════╝   ╚═╝   ╚═╝   ╚═╝   ╚══════╝╚══════╝',
];

const TITLE_MEDIUM = [
  '█▄ ▄█ ▄▀▄ ▄▀▀▀ █ ▄▀▀ ▀█▀ █ ▀█▀ █   █▀▀',
  '█ ▀ █ █▀█ █ ▀█ █ █    █  █  █  █   █▀ ',
  '▀   ▀ ▀ ▀ ▀▀▀▀ ▀ ▀▀▀  ▀  ▀  ▀  ▀▀▀ ▀▀▀',
];

const TITLE_SMALL = ['✦ MAGICTITLE'];

function getBannerParts(columns = process.stdout.columns || 100) {
  if (columns >= 93) {
    return {
      titleLines: TITLE_FULL,
      subtitle: '✦ Subtitle Generator and translate English to Burmese ✦',
      startRow: 0,
    };
  }
  if (columns >= 56) {
    return {
      titleLines: TITLE_MEDIUM,
      subtitle: '✦ Subtitle Generator (EN → MY) ✦',
      startRow: 1,
    };
  }
  return {
    titleLines: TITLE_SMALL,
    subtitle: '✦ Subtitle Generator ✦',
    startRow: 2,
  };
}

export function printStartupBanner() {
  const { titleLines, subtitle, startRow } = getBannerParts();
  const colPad = ' '.repeat(LOGO_LINES[0].length + 1);
  const logoCol = geminiGradient(LOGO_LINES.join('\n')).split('\n');
  const titleCol = geminiGradient(titleLines.join('\n')).split('\n');
  const styledSubtitle = `\x1b[36m\x1b[1m${subtitle}\x1b[0m`;
  const totalRows = Math.max(LOGO_LINES.length, startRow + titleLines.length + 1);

  const lines = [''];
  for (let r = 0; r < totalRows; r++) {
    const left = r < LOGO_LINES.length ? `${logoCol[r]} ` : colPad;
    const tIdx = r - startRow;
    let right = '';
    if (tIdx >= 0 && tIdx < titleCol.length) right = titleCol[tIdx];
    else if (tIdx === titleCol.length) right = styledSubtitle;
    lines.push(left + right);
  }
  process.stdout.write(lines.join('\n') + '\n\n');
}

export function Banner() {
  const h = React.createElement;
  const { titleLines, subtitle } = getBannerParts();

  return h(
    Box,
    { flexDirection: 'row', marginBottom: 1, paddingX: 1, alignItems: 'center' },
    h(Text, null, geminiGradient(LOGO_LINES.join('\n'))),
    h(
      Box,
      { flexDirection: 'column', marginLeft: 1 },
      h(Text, null, geminiGradient(titleLines.join('\n'))),
      h(Text, { bold: true, color: 'cyan' }, subtitle)
    )
  );
}

export function StatusBar({ currentProvider }) {
  const provider = currentProvider || CONFIG.defaultService;
  const activeModel = getActiveModel();
  const isActive = isModelActive();
  const compact = (process.stdout.columns || 100) < 93;

  const h = React.createElement;

  const aiLabel = compact ? 'AI: ' : 'AI Provider: ';
  const aiValue = provider === 'groq'
    ? (compact ? '⚡ Groq' : '⚡ Groq (Qwen 3.8)')
    : (compact ? '✦ Gemini' : '✦ Google Gemini (3.5 Flash Lite)');
  const whisperValue = isActive && activeModel
    ? (compact ? activeModel.displayName : `● ${activeModel.displayName} [Active]`)
    : (compact ? 'None' : '○ None (Select Model in Menu)');

  return h(
    Box,
    {
      borderStyle: 'round',
      borderColor: 'cyan',
      paddingX: 2,
      marginBottom: 1,
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      columnGap: 2,
    },
    h(
      Box,
      null,
      h(Text, { bold: true, color: 'cyan' }, aiLabel),
      h(
        Text,
        { color: provider === 'groq' ? 'yellowBright' : 'magentaBright', bold: true },
        aiValue
      )
    ),
    h(
      Box,
      null,
      h(Text, { color: 'cyan', bold: true }, 'Whisper: '),
      h(Text, { color: isActive && activeModel ? 'greenBright' : 'yellow', bold: true }, whisperValue)
    )
  );
}

