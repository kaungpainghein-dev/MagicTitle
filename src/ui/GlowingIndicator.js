import React from 'react';
import { Box, Text } from 'ink';

export function GlowingIndicator({ isSelected = false }) {
  const h = React.createElement;
  return h(
    Box,
    { marginRight: 1 },
    h(
      Text,
      { color: isSelected ? 'cyanBright' : 'gray', bold: true },
      isSelected ? '▶' : ' '
    )
  );
}

export function GlowingItem({ isSelected = false, label }) {
  const h = React.createElement;
  return h(
    Text,
    { color: isSelected ? 'cyanBright' : 'white', bold: isSelected },
    label
  );
}

export function VideoPickerItem({ isSelected = false, label, value }) {
  const h = React.createElement;

  if (!value || typeof value !== 'object' || !value.fileName) {
    return h(
      Text,
      { color: isSelected ? 'cyanBright' : 'white', bold: isSelected },
      label
    );
  }

  const v = value;
  const badges = [];
  if (v.hasEnSrt) badges.push(h(Text, { key: 'en', color: 'greenBright', bold: true }, '[EN]'));
  if (v.hasMySrt) badges.push(h(Text, { key: 'my', color: 'magentaBright', bold: true }, '[MY]'));
  if (v.hasOutputVideo) badges.push(h(Text, { key: 'sub', color: 'cyanBright', bold: true }, '[SUBTITLED]'));

  return h(
    Box,
    { flexDirection: 'column', flexShrink: 1 },
    h(
      Text,
      { color: isSelected ? 'cyanBright' : 'white', bold: isSelected, wrap: 'truncate-end' },
      v.fileName
    ),
    isSelected && badges.length > 0
      ? h(Box, { flexDirection: 'row', flexWrap: 'wrap', columnGap: 1 }, ...badges)
      : null
  );
}

export function FooterBar({ hints = '[↑/↓] Navigate  •  [ENTER] Select' }) {
  const h = React.createElement;
  return h(
    Box,
    { marginTop: 1, paddingX: 1 },
    h(Text, { color: 'gray' }, hints)
  );
}
