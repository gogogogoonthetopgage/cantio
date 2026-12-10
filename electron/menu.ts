import { Menu, app } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import type { AppView, TransportShortcutAction } from '../src/types/models';

export interface AppMenuHandlers {
  onNavigate: (view: AppView) => void;
  onTransport: (action: TransportShortcutAction) => void;
  onExportBackup?: () => void;
  onImportAudio?: () => void;
  onImportMidi?: () => void;
}

/**
 * Builds the native macOS (and cross-platform fallback) application menu for Cantio.
 *
 * Note on Playback shortcuts: bare Space is intentionally NOT bound as a global menu
 * accelerator so typing in lyrics editors or search fields is never hijacked. The menu
 * exposes Cmd+P for Play/Pause while the renderer handles bare Space outside text inputs.
 */
export function buildApplicationMenu(handlers: AppMenuHandlers): Menu {
  const isMac = process.platform === 'darwin';
  const appName = app.getName() || 'Cantio';

  const navigate = (view: AppView) => () => {
    handlers.onNavigate(view);
  };

  const transport = (action: TransportShortcutAction) => () => {
    handlers.onTransport(action);
  };

  const template: MenuItemConstructorOptions[] = [];

  // macOS App Menu
  if (isMac) {
    template.push({
      label: appName,
      submenu: [
        { label: `About ${appName}`, role: 'about' },
        { type: 'separator' },
        {
          label: 'Preferences…',
          accelerator: 'CommandOrControl+,',
          click: navigate('settings'),
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { label: `Hide ${appName}`, role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: `Quit ${appName}`, role: 'quit' },
      ],
    });
  }

  // File Menu
  const fileSubmenu: MenuItemConstructorOptions[] = [
    {
      label: 'Import Audio Track…',
      accelerator: 'CommandOrControl+O',
      click: () => {
        if (handlers.onImportAudio) {
          handlers.onImportAudio();
        } else {
          handlers.onNavigate('singalong');
        }
      },
    },
    {
      label: 'Import MIDI…',
      accelerator: 'CommandOrControl+Shift+O',
      click: () => {
        if (handlers.onImportMidi) {
          handlers.onImportMidi();
        } else {
          handlers.onNavigate('singalong');
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Export Progress Backup…',
      accelerator: 'CommandOrControl+Shift+E',
      click: () => {
        if (handlers.onExportBackup) {
          handlers.onExportBackup();
        } else {
          handlers.onNavigate('settings');
        }
      },
    },
  ];

  if (!isMac) {
    fileSubmenu.push(
      { type: 'separator' },
      {
        label: 'Preferences…',
        accelerator: 'CommandOrControl+,',
        click: navigate('settings'),
      },
      { type: 'separator' },
      { role: 'quit' },
    );
  }

  template.push({
    label: 'File',
    submenu: fileSubmenu,
  });

  // Edit Menu (required on macOS for clipboard & text editing in lyrics/forms)
  template.push({
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(isMac
        ? ([
            { role: 'pasteAndMatchStyle' },
            { role: 'delete' },
            { role: 'selectAll' },
          ] as MenuItemConstructorOptions[])
        : ([
            { role: 'delete' },
            { type: 'separator' },
            { role: 'selectAll' },
          ] as MenuItemConstructorOptions[])),
    ],
  });

  // View / Navigate Menu
  template.push({
    label: 'View',
    submenu: [
      { label: 'Home', accelerator: 'CommandOrControl+1', click: navigate('home') },
      { label: 'Range Finder', accelerator: 'CommandOrControl+2', click: navigate('range') },
      { label: 'Pitch Studio', accelerator: 'CommandOrControl+3', click: navigate('studio') },
      { label: 'Warmups', accelerator: 'CommandOrControl+4', click: navigate('warmups') },
      { label: 'Ear Training', accelerator: 'CommandOrControl+5', click: navigate('ear') },
      { label: 'Sing-Along', accelerator: 'CommandOrControl+6', click: navigate('singalong') },
      { label: 'Skill Path', accelerator: 'CommandOrControl+7', click: navigate('progress') },
      { label: 'Settings', accelerator: 'CommandOrControl+8', click: navigate('settings') },
      { type: 'separator' },
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  });

  // Playback Menu
  template.push({
    label: 'Playback',
    submenu: [
      {
        label: 'Play / Pause',
        accelerator: 'CommandOrControl+P',
        click: transport('play-pause'),
      },
      {
        label: 'Record Take',
        accelerator: 'CommandOrControl+Shift+R',
        click: transport('record'),
      },
    ],
  });

  // Window Menu
  template.push({
    label: 'Window',
    submenu: isMac
      ? [
          { role: 'minimize' },
          { role: 'zoom' },
          { type: 'separator' },
          { role: 'front' },
          { type: 'separator' },
          { role: 'close' },
        ]
      : [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }],
  });

  return Menu.buildFromTemplate(template);
}

export function setupApplicationMenu(handlers: AppMenuHandlers): Menu {
  const menu = buildApplicationMenu(handlers);
  Menu.setApplicationMenu(menu);
  return menu;
}
