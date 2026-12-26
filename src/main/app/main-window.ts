import { join } from 'node:path';

import { BrowserWindow, Menu, session } from 'electron';

const WINDOW_BACKGROUND = '#2C2A2B';
const TRAFFIC_LIGHTS = { x: 16, y: 17 };

function installMenu(): void {
  // No "Reload" or developer tools: a reload would drop the open terminals.
  const appMenu = process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : [];
  Menu.setApplicationMenu(Menu.buildFromTemplate([...appMenu, { role: 'editMenu' }, { role: 'windowMenu' }]));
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
      devTools: process.env.NODE_ENV === 'development',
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

export function loadPage(window: BrowserWindow): Promise<void> {
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (developmentUrl !== undefined) return window.loadURL(developmentUrl);
  return window.loadFile(join(import.meta.dirname, '../renderer/index.html'));
}
