import { useState, type ReactNode } from 'react';

import { hasCommandKey, isMac } from '../../helpers/platform.js';
import { Modal } from '../../ui/modal.js';
import type { Draft, OpenEditor } from './editing-store.js';
import { describeNoText, ValueButtons } from './value-buttons.js';

type CellDialogProps = {
  editor: OpenEditor;
  onKeep: (editor: OpenEditor, value: Draft) => void;
  onCancel: (editor: OpenEditor) => void;
};

const WINDOWS_LINE_ENDING = '\r\n';

/** A text area knows only \n. What is not changed must not come back with other line endings. */
function toUnixLines(draft: Draft): Draft {
  return typeof draft === 'string' ? draft.replaceAll(/\r\n?/g, '\n') : draft;
}

function withLineEndingsOf(value: Draft, draft: Draft): Draft {
  if (typeof value !== 'string' || typeof draft !== 'string') return draft;
  return value.includes(WINDOWS_LINE_ENDING) ? draft.replaceAll('\n', WINDOWS_LINE_ENDING) : draft;
}

/** For long texts and those of several lines. */
export function CellDialog({ editor, onKeep, onCancel }: CellDialogProps): ReactNode {
  const [draft, setDraft] = useState(() => toUnixLines(editor.draft));
  const keep = (value: Draft): void => {
    onKeep(editor, withLineEndingsOf(editor.value, value));
  };
  const cancel = (): void => {
    onCancel(editor);
  };

  return (
    <Modal title={editor.column.name} size="large" onClose={cancel}>
      <div className="cell-dialog">
        <textarea
          aria-label={editor.column.name}
          data-autofocus
          rows={16}
          value={draft ?? ''}
          placeholder={describeNoText(draft)}
          spellCheck={false}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !hasCommandKey(event)) return;
            event.preventDefault();
            keep(draft);
          }}
        />
        <div className="actions">
          <ValueButtons editor={editor} draft={draft} onChoose={keep} />
          <span className="space" />
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            title={isMac ? '⌘↵' : 'Ctrl+Enter'}
            onClick={() => {
              keep(draft);
            }}
          >
            Keep
          </button>
        </div>
      </div>
    </Modal>
  );
}
