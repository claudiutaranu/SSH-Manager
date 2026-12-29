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
  /** Only beside the text. A row of the table has no place for them. */
  renderActions?: ((index: number) => ReactNode) | undefined;
};

/** The same documents, as text or as a table. */
export function DocumentResult(props: DocumentResultProps): ReactNode {
  const { page, isOutdated = false, sort = null, onSort, renderActions } = props;
  const layout = useDocumentLayout((setting) => setting.layout);
  if (page.documents.length === 0) return <p className="database-message">No documents.</p>;
  if (layout === 'json') {
    return <DocumentList documents={page.documents} isOutdated={isOutdated} renderActions={renderActions} />;
  }
  const { grid, isCut, milliseconds } = page;
  return (
    <ResultGrid
      isOutdated={isOutdated}
      label="Documents"
      result={{ ...grid, isCut, milliseconds, shortenedCells: [] }}
      sort={sort}
      {...(onSort && { onSort })}
    />
  );
}
