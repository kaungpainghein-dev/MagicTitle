import React from 'react';
import { render } from 'ink';
import { App } from './app.js';
import { printStartupBanner } from './ui/Banner.js';

// Completely wipe viewport and scrollback buffer at startup for a fresh canvas
process.stdout.write('\x1b[2J\x1b[3J\x1b[H');

// Print branded ASCII banner permanently to terminal stdout once
printStartupBanner();

// Redraw immediately on terminal resize inside a synchronized update
let resizeTick = 0;
const onResize = () => {
  process.stdout.write('\x1b[?2026h');
  appInstance.clear();
  process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
  printStartupBanner();
  appInstance.rerender(React.createElement(App, { resizeTick: ++resizeTick, onResetScreen: onResize }));
  process.stdout.write('\x1b[?2026l');
};

// Render Ink app in standard scrollable terminal mode
const appInstance = render(React.createElement(App, { onResetScreen: onResize }), {
  exitOnCtrlC: true,
});
process.stdout.on('resize', onResize);

appInstance.waitUntilExit().then(() => {
  process.stdout.off('resize', onResize);
}).catch((err) => {
  console.error('MagicTitle Error:', err);
});
