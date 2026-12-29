import { Maximize2 } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { hasCommandKey } from '../../helpers/platform.js';
import type { Draft, OpenEditor } from './editing-store.js';
import { describeNoText, ValueButtons } from './value-buttons.js';

type CellInputProps = {
  editor: OpenEditor;
  onKeep: (editor: OpenEditor, value: Draft) => void;
  onCancel: (editor: OpenEditor) => void;
  /** Goes on in the large editor. */
  onEnlarge: (editor: OpenEditor, draft: Draft) => void;
};

const ICON_SIZE = 13;

/** Holds what is typed on its own, so a key press draws nothing else. */
export function CellInput({ editor, onKeep, onCancel, onEnlarge }: CellInputProps): ReactNode {
  const [draft, setDraft] = useState(editor.draft);
  const inputRef = useRef<HTMLInputElement>(null);
  const isFinished = useRef(false);

  const finish = (action: () => void, returnsFocus = true): void => {
    if (isFinished.current) return;
    // Before the focus moves, because that alone would keep the text.
    isFinished.current = true;
    if (returnsFocus) inputRef.current?.closest('td')?.focus();
    action();
  };
  const keep = (value: Draft, returnsFocus = true): void => {
    finish(() => {
      onKeep(editor, value);
    }, returnsFocus);
  };
  /** A refresh or another page can take the row away while something is typed. */
  const keepWhenTakenAway = useEffectEvent(() => {
    keep(draft, false);
  });
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => {
      keepWhenTakenAway();
    };
  }, []);

  /** This field would remove the line breaks without a word. */
  const insertLines = (data: DataTransfer): boolean => {
    const text = data.getData('text');
    const input = inputRef.current;
    if (!/[\r\n]/.test(text) || !input) return false;
    const { value, selectionStart, selectionEnd } = input;
    const start = value.slice(0, selectionStart ?? value.length);
    const end = value.slice(selectionEnd ?? value.length);
    finish(() => {
      onEnlarge(editor, start + text + end);
    });
    return true;
  };

  const handleKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Backspace' && event.shiftKey && hasCommandKey(event) && editor.column.isNullable) {
      event.preventDefault();
      keep(null);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      finish(() => {
        onCancel(editor);
      });
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) {
        finish(() => {
          onEnlarge(editor, draft);
        });
      } else {
        keep(draft);
      }
    }
    // The grid then goes on to the next cell.
    if (event.key === 'Tab') keep(draft);
  };

  return (
    <span
      className="cell-input"
      onBlur={(event) => {
        const { currentTarget, relatedTarget } = event;
        // The whole window lost the focus when the field still has it.
        if (currentTarget.contains(relatedTarget) || currentTarget.contains(document.activeElement)) return;
        keep(draft, false);
      }}
    >
      <input
        ref={inputRef}
        aria-label={editor.column.name}
        value={draft ?? ''}
        placeholder={describeNoText(draft)}
        spellCheck={false}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onKeyDown={handleKey}
        onPaste={(event) => {
          if (insertLines(event.clipboardData)) event.preventDefault();
        }}
        onDrop={(event) => {
          if (insertLines(event.dataTransfer)) event.preventDefault();
        }}
      />
      <span
        className="cell-tools"
        // Otherwise the field loses the focus first, which would keep its text.
        onMouseDown={(event) => {
          event.preventDefault();
        }}
      >
        <ValueButtons editor={editor} draft={draft} onChoose={keep} />
        <button
          type="button"
          title="Shift+Enter"
          onClick={() => {
            finish(() => {
              onEnlarge(editor, draft);
            });
          }}
        >
          <Maximize2 size={ICON_SIZE} aria-hidden />
          Several lines
        </button>
      </span>
    </span>
  );
}
