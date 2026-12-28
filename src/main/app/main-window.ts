import { join } from 'node:path';

import { app, BrowserWindow, Menu, session, type MenuItemConstructorOptions } from 'electron';

import { PAGE_URL, servePage } from './page-protocol.js';

const WINDOW_BACKGROUND = '#2C2A2B';
const TRAFFIC_LIGHTS = { x: 16, y: 17 };

function installMenu(): void {
  // No "Reload" or developer tools: a reload would drop the open terminals.
  // Elsewhere the window menu closes the app with Ctrl+W, which deletes a word in every shell.
  const template: MenuItemConstructorOptions[] =
    process.platform === 'darwin'
      ? [{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]
      : [{ role: 'editMenu' }];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** The page is isolated: no Node.js, no navigation, no new windows, no device permissions. */
export function createMainWindow(): BrowserWindow {
  installMenu();
  session.defaultSession.setPermissionRequestHandler((_page, _permission, respond) => {
    respond(false);
  });
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 540,
    show: false,
    title: 'SSH Manager',
    backgroundColor: WINDOW_BACKGROUND,
    // On macOS the page draws its own title bar around the system window buttons.
    ...(process.platform === 'darwin' && { titleBarStyle: 'hidden', trafficLightPosition: TRAFFIC_LIGHTS }),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  });
  window.once('ready-to-show', () => {
    window.show();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  return window;
}

export async function loadPage(window: BrowserWindow): Promise<void> {
  const closing = new AbortController();
  window.once('close', () => {
    closing.abort();
  });
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  try {
    // An installed app must ignore this variable, or it could be pointed at a hostile page.
    if (!app.isPackaged && developmentUrl !== undefined) await window.loadURL(developmentUrl);
    else {
      servePage(join(import.meta.dirname, '../renderer'));
      await window.loadURL(PAGE_URL);
    }
  } catch (error) {
    // Closing the window right away stops the loading, and is no failure to report.
    if (!closing.signal.aborted) throw error;
  }
}
