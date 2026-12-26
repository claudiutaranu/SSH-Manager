import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import type { ImportPreview, ImportReport } from '@shared/ipc-contract.js';

import { request } from '../app/api-client.js';
import { describeError } from '../app/error-messages.js';
import { countItems, ImportDialog } from './import-dialog.js';

type Import<Input> = {
  start: (input: Input) => void;
  isReading: boolean;
  /** What went wrong or what was imported, and the dialog for choosing while it is open. */
  result: ReactNode;
};

/** The part that every kind of import shares: read a source, choose from it, report what was added. */
export function useImport<Input>(read: (input: Input) => Promise<ImportPreview | null>, advice: string): Import<Input> {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const reading = useMutation({
    mutationFn: read,
    onMutate: () => {
      setReport(null);
    },
    onSuccess: setPreview,
  });

  const cancel = (): void => {
    setPreview(null);
    void request('import:cancel', null);
  };

  return {
    start: reading.mutate,
    isReading: reading.isPending,
    result: (
      <>
        {reading.error && (
          <p className="error" role="alert">
            {describeError(reading.error)}
          </p>
        )}
        {report && (
          <p role="status">
            {`Imported ${countItems(report.hosts, 'host')}, ${countItems(report.keys, 'key')} and ${countItems(report.groups, 'group')}. ${advice}`}
          </p>
        )}
        {preview && (
          <ImportDialog
            preview={preview}
            onClose={cancel}
            onImported={(imported) => {
              setPreview(null);
              setReport(imported);
            }}
          />
        )}
      </>
    ),
  };
}
