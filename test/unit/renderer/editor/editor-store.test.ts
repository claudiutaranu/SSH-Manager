import { beforeEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@renderer/editor/editor-store.js';

const { open, close, closeAll, markChanged } = useEditorStore.getState();
const activePath = (tabId: string): string | undefined => useEditorStore.getState().activePaths[tabId];
const pathsOf = (tabId: string): string[] =>
  useEditorStore
    .getState()
    .files.filter((file) => file.tabId === tabId)
    .map(({ path }) => path);

describe('editor store', () => {
  beforeEach(() => {
    useEditorStore.setState({ files: [], activePaths: {} });
    open('one', '/a');
    open('one', '/b');
    open('two', '/a');
  });

  it('opens a file once, and shows it when it is opened again', () => {
    markChanged('one', '/a', true);

    open('one', '/a');

    expect(pathsOf('one')).toEqual(['/a', '/b']);
    expect(activePath('one')).toBe('/a');
    expect(useEditorStore.getState().files[0]?.hasChanges).toBe(true);
  });

  it('keeps the same path on two servers apart', () => {
    markChanged('two', '/a', true);

    expect(useEditorStore.getState().files.map(({ hasChanges }) => hasChanges)).toEqual([false, false, true]);
  });

  it('shows another file of the same tab after closing the one on the screen', () => {
    close('one', '/b');
    expect(activePath('one')).toBe('/a');
    close('one', '/a');
    expect(activePath('one')).toBe('');
    expect(pathsOf('two')).toEqual(['/a']);
  });

  it('stays on the file on the screen when another one is closed', () => {
    close('one', '/a');
    expect(activePath('one')).toBe('/b');
  });

  it('closes everything of one connection only', () => {
    closeAll('one');
    expect(pathsOf('one')).toEqual([]);
    expect(pathsOf('two')).toEqual(['/a']);
  });
});
