import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useRef, type ReactNode } from 'react';

import type { EditableTable, RowChange } from '@shared/database-changes.js';
import type { TableName } from '@shared/database.js';
import { request, RequestError } from '../../api/api-client.js';
import { ErrorMessage } from '../../ui/error-message.js';
import { Modal } from '../../ui/modal.js';
import type { DatabaseSource } from '../database-queries.js';
import { nameChanges } from './changes-bar.js';

type ReviewDialogProps = {
  source: DatabaseSource;
  name: TableName;
  changes: readonly RowChange[];
  /** What changes in other tables too. */
  links: Pick<EditableTable, 'dependents' | 'followers'>;
  /** Every change stays. */
  onBack: () => void;
  onSaved: () => void;
  /** Shows what is in the database now, and every change stays. */
  onReload: () => void;
  onDiscardAndReload: () => void;
};

const MAX_STATEMENT_LENGTH = 10_000;

function shortenStatement(statement: string): string {
  const missing = statement.length - MAX_STATEMENT_LENGTH;
  if (missing <= 0) return statement;
  return `${statement.slice(0, MAX_STATEMENT_LENGTH)}… (${missing.toLocaleString('en-GB')} more characters)`;
}

function hasCode(error: Error | null, code: string): boolean {
  return error instanceof RequestError && error.code === code;
}

export function ReviewDialog(props: ReviewDialogProps): ReactNode {
  const { source, name, changes, links, onBack, onSaved, onReload, onDiscardAndReload } = props;
  const { sessionId, loginId } = source;
  const payload = { sessionId, loginId, ...name, changes: [...changes] };
  const preview = useQuery({
    // The changes themselves can be large, and each review is asked for only once.
    queryKey: ['database-preview', useId()],
    queryFn: () => request('database:preview-changes', payload),
    gcTime: 0,
    staleTime: Infinity,
  });
  const isSending = useRef(false);
  const saving = useMutation({
    mutationFn: () => request('database:save-changes', payload),
    onSuccess: onSaved,
    onSettled: () => {
      isSending.current = false;
    },
  });
  const error = saving.error ?? preview.error;
  const isChanged = hasCode(error, 'DATABASE_ROW_CHANGED');
  const isUnknown = hasCode(error, 'DATABASE_CHANGE_UNKNOWN');
  const deletesRows = changes.some(({ type }) => type === 'delete');

  const { dependents } = links;
  const changedColumns = new Set(
    changes.flatMap((change) => (change.type === 'update' ? Object.keys(change.after) : [])),
  );
  const followers = links.followers.filter(({ columns }) => columns.some((column) => changedColumns.has(column)));

  const close = (): void => {
    if (!isSending.current) onBack();
  };
  const save = (): void => {
    // A second click can come before the button is drawn as disabled.
    if (isSending.current) return;
    isSending.current = true;
    saving.mutate();
  };

  return (
    <Modal title={`Save ${nameChanges(changes.length)} in ${name.table}`} size="large" onClose={close}>
      <div className="review">
        {preview.isPending && <p>Loading…</p>}
        {preview.data && (
          <ol className="statements" aria-label="Commands" tabIndex={0}>
            {preview.data.statements.map((statement, index) => (
              // They never change while they are shown.
              <li key={index}>{shortenStatement(statement)}</li>
            ))}
          </ol>
        )}
        {deletesRows && dependents.length > 0 && (
          <div className="dependents">
            <p>Deleting rows also changes other tables:</p>
            <ul>
              {dependents.map(({ table, effect }) => (
                <li key={`${table}-${effect}`}>
                  <strong>{table}</strong>
                  {effect === 'delete'
                    ? ' – rows that belong to a deleted row are deleted too'
                    : ' – rows that point to a deleted row lose that link'}
                </li>
              ))}
            </ul>
          </div>
        )}
        {followers.length > 0 && (
          <div className="dependents">
            <p>Rows of other tables that point to a changed row are changed too:</p>
            <ul>
              {followers.map(({ table }) => (
                <li key={table}>
                  <strong>{table}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ErrorMessage error={error} />
        {isChanged && <p>Your changes are still here.</p>}
        {isUnknown && (
          <p>
            Nobody knows whether this was saved. Reload the rows and compare them with your changes before you save
            again, or new rows could be added twice.
          </p>
        )}
        <div className="actions">
          {(isChanged || isUnknown) && (
            <button type="button" className="danger" disabled={saving.isPending} onClick={onDiscardAndReload}>
              Discard mine and reload
            </button>
          )}
          {isUnknown && (
            <button type="button" disabled={saving.isPending} onClick={onReload}>
              Reload the rows
            </button>
          )}
          <button type="button" data-autofocus disabled={saving.isPending} onClick={close}>
            Back
          </button>
          <button
            type="button"
            className="primary"
            disabled={!preview.isSuccess || saving.isPending || isUnknown}
            onClick={save}
          >
            {saving.isPending ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
