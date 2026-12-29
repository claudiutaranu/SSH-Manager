import type { ReactNode } from 'react';

import { isMac } from '../../helpers/platform.js';
import type { Draft, OpenEditor } from './editing-store.js';

type ValueButtonsProps = { editor: OpenEditor; draft: Draft; onChoose: (value: Draft) => void };

export const NULL_SHORTCUT = isMac ? '⌘⇧⌫' : 'Ctrl+Shift+Backspace';

/** What a field shows when it has no text, so NULL, the default and an empty text do not look alike. */
export function describeNoText(draft: Draft): string {
  if (draft === undefined) return 'default';
  return draft === null ? 'NULL' : 'empty text';
}

/** For what cannot be typed. */
export function ValueButtons({ editor: { row, column }, draft, onChoose }: ValueButtonsProps): ReactNode {
  const choices = [
    { label: 'Set NULL', value: null, isOffered: column.isNullable && draft !== null, hint: NULL_SHORTCUT },
    { label: 'Set empty text', value: '', isOffered: draft === null || draft === undefined },
    { label: 'Use default', value: undefined, isOffered: row.isNew && draft !== undefined },
  ];
  return choices
    .filter(({ isOffered }) => isOffered)
    .map(({ label, value, hint }) => (
      <button
        key={label}
        type="button"
        title={hint}
        onClick={() => {
          onChoose(value);
        }}
      >
        {label}
      </button>
    ));
}
