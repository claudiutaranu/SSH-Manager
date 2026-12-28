import type { ReactNode } from 'react';

import type { TableName } from '@shared/database.js';
import { request } from '../../api/api-client.js';
import type { DatabaseSource } from '../database-queries.js';
import { QueryWorkspace } from '../query-workspace.js';
import { DocumentResult } from './document-result.js';
import { LayoutSwitch } from './layout-switch.js';

type PipelineViewProps = { source: DatabaseSource; name: TableName; isActive: boolean };

const FIRST_PIPELINE = `[
  { $match: {} },
  { $sort: { _id: -1 } }
]`;

export function PipelineView({ source: { sessionId, loginId }, name, isActive }: PipelineViewProps): ReactNode {
  const toRequest = (pipeline: string) => ({
    sessionId,
    loginId,
    ...name,
    query: { type: 'aggregate' as const, pipeline },
  });
  return (
    <QueryWorkspace
      language="javascript"
      initialText={FIRST_PIPELINE}
      isActive={isActive}
      onRun={(pipeline) => request('database:documents', { ...toRequest(pipeline), page: 0 })}
      exportFormat="JSON"
      onExport={(pipeline) => request('database:export-documents', toRequest(pipeline))}
      renderStatus={(result) => (
        <>
          <LayoutSwitch />
          <span className="hint" role="status">
            {result
              ? `${result.isCut ? `First ${result.documents.length}` : result.documents.length} documents in ${result.milliseconds} ms`
              : `Over ${name.table}`}
          </span>
        </>
      )}
      renderResult={(result) => <DocumentResult page={result} />}
    />
  );
}
