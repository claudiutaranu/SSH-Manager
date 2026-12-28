import { useMutation } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import type { ReactNode } from 'react';

import { ErrorMessage } from '../ui/error-message.js';

type ExportButtonProps = {
  format?: 'CSV' | 'JSON';
  isDisabled?: boolean;
  /** Null when the user chose no file. */
  onExport: () => Promise<{ rowCount: number | null }>;
};

const ICON_SIZE = 14;

/** Saves every row, not only those on the screen. */
export function ExportButton({ format = 'CSV', isDisabled = false, onExport }: ExportButtonProps): ReactNode {
  const exporting = useMutation({ mutationFn: onExport });
  const rowCount = exporting.data?.rowCount ?? null;

  return (
    <>
      <button
        type="button"
        disabled={isDisabled || exporting.isPending}
        onClick={() => {
          exporting.mutate();
        }}
      >
        <Download size={ICON_SIZE} aria-hidden />
        {exporting.isPending ? 'Exporting…' : `Export ${format}`}
      </button>
      <ErrorMessage error={exporting.error} />
      {rowCount !== null && (
        <span role="status">{`${rowCount.toLocaleString('en-GB')} ${format === 'CSV' ? 'rows' : 'documents'} saved`}</span>
      )}
    </>
  );
}
