import type { ReactNode } from 'react';

import type { DocumentPage, RowSort } from '@shared/database.js';
import { ResultGrid } from '../result-grid.js';
import { DocumentList } from './document-list.js';
import { useDocumentLayout } from './use-document-layout.js';

type DocumentResultProps = {
  page: DocumentPage;
  isOutdated?: boolean;
  sort?: RowSort | null;
  onSort?: (field: string) => void;
};

/** The same documents, as text or as a table. */
export function DocumentResult({ page, isOutdated = false, sort = null, onSort }: DocumentResultProps): ReactNode {
  const layout = useDocumentLayout((setting) => setting.layout);
  if (page.documents.length === 0) return <p className="database-message">No documents.</p>;
  if (layout === 'json') return <DocumentList documents={page.documents} isOutdated={isOutdated} />;
  const { grid, isCut, milliseconds } = page;
  return (
    <ResultGrid
      isOutdated={isOutdated}
      label="Documents"
      result={{ ...grid, isCut, milliseconds }}
      sort={sort}
      {...(onSort && { onSort })}
    />
  );
}
