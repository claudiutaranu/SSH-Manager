import type { BrowserWindow, MessageBoxOptions } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Prompts } from '@main/app/prompts.js';
import { standIn } from '@support/stand-in.js';

const system = vi.hoisted(
  (): {
    pressed: number;
    isLocked: boolean;
    isCancelled: boolean;
    suggested: unknown[];
    shown: MessageBoxOptions[];
  } => ({
    pressed: 0,
    isLocked: false,
    isCancelled: false,
    suggested: [],
    shown: [],
  }),
);
vi.mock('electron', () => ({
  dialog: {
    showSaveDialog: (_window: unknown, { defaultPath }: { defaultPath: string }) => {
      system.suggested.push(defaultPath);
      return Promise.resolve({ canceled: system.isCancelled, filePath: system.isCancelled ? '' : '/x' });
    },
    showOpenDialog: () => Promise.resolve({ filePaths: system.isCancelled ? [] : ['/x'] }),
    showMessageBox: (_window: unknown, options: MessageBoxOptions) => {
      system.shown.push(options);
      return Promise.resolve({ response: system.pressed, checkboxChecked: false });
    },
    showMessageBoxSync: (_window: unknown, options: MessageBoxOptions) => {
      system.shown.push(options);
      return system.pressed;
    },
  },
}));

const prompts = new Prompts(standIn<BrowserWindow>({}), () => {
  if (system.isLocked) throw new Error('locked');
});
const SERVER = '“web-1” (deploy@192.0.2.1)';
const CONFLICT = { path: '/srv/a.txt', place: SERVER, existing: null, incoming: null };
const QUESTIONS: [string, () => boolean | Promise<boolean>][] = [
  ['deleting a file on the server', () => prompts.confirmDelete('/srv/a.txt', SERVER)],
  ['forgetting a database login', () => prompts.confirmForget('app@127.0.0.1:3306')],
  ['deleting a host', () => prompts.confirmRemoval('web')],
  ['showing a password', () => prompts.confirmReveal('web')],
  ['deleting a group', () => prompts.confirmGroupRemoval('Shop')],
  ['deleting identical keys', () => prompts.confirmMerge('ops', 2)],
  ['quitting with unsaved work', () => prompts.confirmDiscard()],
];

describe('Prompts', () => {
  beforeEach(() => {
    system.shown.length = 0;
    system.isLocked = false;
    system.isCancelled = false;
    system.suggested.length = 0;
  });

  it.each(QUESTIONS)('makes Enter and Escape mean "no" for %s', async (_name, ask) => {
    system.pressed = 1;
    expect(await ask()).toBe(false);
    system.pressed = 0;
    expect(await ask()).toBe(true);

    const { buttons, defaultId, cancelId } = system.shown[0] ?? {};
    expect(buttons?.[1]).toBe('Cancel');
    expect([defaultId, cancelId]).toEqual([1, 1]);
  });

  it('takes no answer once the app is locked', async () => {
    system.pressed = 0;
    system.isLocked = true;

    await expect(prompts.confirmDelete('/srv/a.txt', SERVER)).rejects.toThrow('locked');
    await expect(prompts.chooseConflict(CONFLICT)).rejects.toThrow('locked');
    await expect(prompts.chooseExportLocation('orders', 'csv')).rejects.toThrow('locked');
    await expect(prompts.chooseSaveLocation('a')).rejects.toThrow('locked');
    await expect(prompts.chooseFiles()).rejects.toThrow('locked');
  });

  it('says on which server a file would be deleted or replaced', async () => {
    await prompts.confirmDelete('/srv/a.txt', SERVER);
    await prompts.chooseConflict(CONFLICT);

    for (const { message } of system.shown) expect(message).toContain(SERVER);
  });

  it('warns when the file that would be replaced was changed later', async () => {
    const older = { size: 1024, modifiedAt: new Date('2026-12-01T10:00:00') };
    const newer = { size: 2048, modifiedAt: new Date('2026-12-28T10:00:00') };

    await prompts.chooseConflict({ ...CONFLICT, existing: newer, incoming: older });
    await prompts.chooseConflict({ ...CONFLICT, existing: older, incoming: newer });

    const [risky, usual] = system.shown.map(({ detail }) => detail);
    expect(risky).toContain('There now: 2 KB, changed 28/12/2026, 10:00');
    expect(risky).toContain('Careful');
    expect(usual).not.toContain('Careful');
  });

  it.each([
    ['saving a file', () => prompts.chooseSaveLocation('a.txt')],
    ['exporting', () => prompts.chooseExportLocation('orders', 'csv')],
    ['sharing', () => prompts.chooseShareLocation()],
    ['opening a shared file', () => prompts.chooseShareFile()],
    ['importing', () => prompts.chooseImportFolder()],
  ])('answers with a place, or with nothing when the user cancels %s', async (_name, choose) => {
    expect(await choose()).toBe('/x');
    system.isCancelled = true;
    expect(await choose()).toBeNull();
  });

  it('uploads nothing when the user cancels, and suggests a file name without folders', async () => {
    expect(await prompts.chooseFiles()).toEqual(['/x']);
    system.isCancelled = true;
    expect(await prompts.chooseFiles()).toEqual([]);

    await prompts.chooseExportLocation('../a\\b:c', 'jsonl');
    expect(system.suggested).toEqual(['..-a-b-c.jsonl']);
  });
});
