import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import type { TableName } from '@shared/database.js';
import type { EditableDocument } from '@shared/database-changes.js';
import { request } from '../../api/api-client.js';
import { ConfirmDialog } from '../../ui/confirm-dialog.js';
import { ErrorMessage } from '../../ui/error-message.js';
import { Modal } from '../../ui/modal.js';
import { databaseKey, type DatabaseSource } from '../database-queries.js';
import { DocumentForm } from './document-form.js';
import { describeDocumentId, writeNewDocument } from './document-ids.js';
import { useSendOnce } from './use-send-once.js';

export type DocumentTask = { type: 'new' } | { type: 'edit' | 'delete'; documentId: string };
type DialogProps = { source: DatabaseSource; name: TableName; onDone: () => void; onClose: () => void };
type ExistingProps = DialogProps & { documentId: string };

/** As it is on the server now. It is asked for every time, and stays the same while it is being edited. */
function useStoredDocument({ source, name, documentId }: ExistingProps) {
  const { tabId, sessionId, loginId } = source;
  return useQuery({
    queryKey: ['stored-document', loginId, tabId, name, documentId],
    queryFn: () => request('database:read-document', { sessionId, loginId, ...name, documentId }),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}

function Notice({ title, error, onClose }: { title: string; error: Error | null; onClose: () => void }): ReactNode {
  return (
    <Modal title={title} onClose={onClose}>
      {error ? <ErrorMessage error={error} /> : <p>Loading…</p>}
      <div className="actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

function NewDocument({ source, name, onDone, onClose }: DialogProps): ReactNode {
  const [text] = useState(writeNewDocument);
  return (
    <DocumentForm
      source={source}
      name={name}
      title={`New document in ${name.table}`}
      text={text}
      existing={null}
      onLoadNewest={() => undefined}
      onSaved={onDone}
      onClose={onClose}
    />
  );
}

function EditDocument(props: ExistingProps): ReactNode {
  const { source, name, documentId, onDone, onClose } = props;
  const stored = useStoredDocument(props);
  const [newest, setNewest] = useState<{ round: number; document: EditableDocument } | null>(null);
  const document = newest?.document ?? stored.data;
  const title = `Edit ${describeDocumentId(documentId)}`;
  if (!document) return <Notice title={title} error={stored.error} onClose={onClose} />;
  const round = newest?.round ?? 0;
  return (
    <DocumentForm
      // Starts again with the text of the newest version.
      key={round}
      source={source}
      name={name}
      title={title}
      text={document.text}
      existing={{ documentId, version: document.version }}
      onLoadNewest={(next) => {
        setNewest({ round: round + 1, document: next });
      }}
      onSaved={onDone}
      onClose={onClose}
    />
  );
}

function DeleteDocument(props: ExistingProps): ReactNode {
  const { source, name, documentId, onDone, onClose } = props;
  const { sessionId, loginId } = source;
  // Read before the question is asked, so what changes until the answer is not deleted unseen.
  const stored = useStoredDocument(props);
  const version = stored.data?.version ?? '';
  const deleting = useSendOnce(
    () => request('database:delete-document', { sessionId, loginId, ...name, documentId, version }),
    onDone,
  );
  const error = stored.error ?? deleting.error;
  if (error || !stored.data) return <Notice title="Delete document" error={error} onClose={onClose} />;
  return (
    <ConfirmDialog
      title="Delete this document?"
      text={`${describeDocumentId(documentId)} is deleted from ${name.table} for good. This cannot be undone.`}
      action={deleting.isPending ? 'Deleting…' : 'Delete document'}
      onConfirm={deleting.send}
      onClose={() => {
        if (!deleting.isPending) onClose();
      }}
    />
  );
}

/** The window for what the user wants to do with a document. */
export function DocumentDialogs(props: Omit<DialogProps, 'onDone'> & { task: DocumentTask }): ReactNode {
  const { task, source, name, onClose } = props;
  const queryClient = useQueryClient();
  const onDone = (): void => {
    onClose();
    const { loginId, tabId } = source;
    void queryClient.invalidateQueries({ queryKey: [...databaseKey(loginId), tabId, 'documents', name] });
  };
  const shared = { source, name, onDone, onClose };
  if (task.type === 'new') return <NewDocument {...shared} />;
  const { type, documentId } = task;
  return type === 'edit' ? (
    <EditDocument {...shared} documentId={documentId} />
  ) : (
    <DeleteDocument {...shared} documentId={documentId} />
  );
}
