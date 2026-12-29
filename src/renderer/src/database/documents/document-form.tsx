import { useState, type ReactNode } from 'react';

import type { TableName } from '@shared/database.js';
import type { EditableDocument } from '@shared/database-changes.js';
import { request, RequestError } from '../../api/api-client.js';
import { ConfirmDialog } from '../../ui/confirm-dialog.js';
import { ErrorMessage } from '../../ui/error-message.js';
import { Modal } from '../../ui/modal.js';
import type { DatabaseSource } from '../database-queries.js';
import { useMarkUnsaved } from '../unsaved-changes.js';
import { useSendOnce } from './use-send-once.js';

type DocumentFormProps = {
  source: DatabaseSource;
  name: TableName;
  title: string;
  text: string;
  /** Null for a new document. */
  existing: { documentId: string; version: string } | null;
  onLoadNewest: (document: EditableDocument) => void;
  onSaved: () => void;
  onClose: () => void;
};

export function DocumentForm(props: DocumentFormProps): ReactNode {
  const { source, name, title, text: firstText, existing, onLoadNewest, onSaved, onClose } = props;
  const { sessionId, loginId } = source;
  // Kept here and not in the window, which goes away while the app is locked.
  const [text, setText] = useState(firstText);
  const [isLeaving, setIsLeaving] = useState(false);
  const hasChanges = text !== firstText;
  useMarkUnsaved(hasChanges);
  const { documentId, version } = existing ?? { documentId: null, version: null };
  const saving = useSendOnce(
    () => request('database:save-document', { sessionId, loginId, ...name, documentId, version, text }),
    onSaved,
  );
  const loading = useSendOnce(
    () => request('database:read-document', { sessionId, loginId, ...name, documentId: documentId ?? '' }),
    onLoadNewest,
  );
  const isBusy = saving.isPending || loading.isPending;
  const wasChangedElsewhere = saving.error instanceof RequestError && saving.error.code === 'DATABASE_ROW_CHANGED';
  const leave = (): void => {
    // The answer tells whether the text is still needed.
    if (isBusy) return;
    if (hasChanges) setIsLeaving(true);
    else onClose();
  };

  return (
    <>
      <Modal title={title} size="large" onClose={leave}>
        <form
          className="document-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!loading.isPending) saving.send();
          }}
        >
          <label>
            Document
            <textarea
              data-autofocus
              value={text}
              readOnly={isBusy}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </label>
          <small>
            {
              'Values are written as in the MongoDB shell, like ObjectId("…"). Fields that stay as they are, are not sent.'
            }
          </small>
          <ErrorMessage error={isBusy ? null : (loading.error ?? saving.error)} />
          <div className="actions">
            {wasChangedElsewhere && existing && (
              <button type="button" className="danger" disabled={isBusy} onClick={loading.send}>
                Discard my text and load the newest version
              </button>
            )}
            <button type="button" disabled={isBusy} onClick={leave}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={isBusy || (existing !== null && !hasChanges)}>
              {saving.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </Modal>
      {isLeaving && (
        <ConfirmDialog
          title="Discard your changes?"
          text="This document is not saved in the database. What you wrote will be lost."
          action="Discard changes"
          onConfirm={onClose}
          onClose={() => {
            setIsLeaving(false);
          }}
        />
      )}
    </>
  );
}
