import type { DatabaseChangeRequests, DatabaseChangeResponses } from '@shared/database-changes.js';
import type {
  DatabaseLoginInput,
  DatabaseLoginSummary,
  DatabaseOverview,
  DatabaseRef,
  DatabaseResult,
  DatabaseSchema,
  DatabaseTable,
  DocumentExport,
  DocumentPage,
  DocumentRequest,
  TablePage,
  TableRef,
  TableStructure,
} from '@shared/database.js';

type SessionRef = { sessionId: string };

export type DatabaseRequests = DatabaseChangeRequests & {
  'database:logins': SessionRef;
  'database:save-login': SessionRef & DatabaseLoginInput;
  'database:forget-login': DatabaseRef;
  'database:overview': DatabaseRef;
  'database:tables': DatabaseRef & { database: string };
  'database:rows': TablePage;
  'database:structure': TableRef;
  'database:schema': DatabaseRef & { database: string };
  'database:query': DatabaseRef & { database: string | null; sql: string };
  'database:export-table': TableRef;
  'database:export-query': DatabaseRef & { database: string | null; sql: string };
  'database:documents': DocumentRequest;
  'database:export-documents': DocumentExport;
};

/** What the main process answers, where it is more than "done". An export answers null when no file was chosen. */
export type DatabaseResponses = DatabaseChangeResponses & {
  'database:logins': DatabaseLoginSummary[];
  'database:save-login': { id: string };
  /** False when the user decided to keep it. */
  'database:forget-login': { isForgotten: boolean };
  'database:overview': DatabaseOverview;
  'database:tables': DatabaseTable[];
  'database:rows': DatabaseResult;
  'database:structure': TableStructure;
  'database:schema': DatabaseSchema;
  'database:query': DatabaseResult;
  'database:export-table': { rowCount: number | null };
  'database:export-query': { rowCount: number | null };
  'database:documents': DocumentPage;
  'database:export-documents': { rowCount: number | null };
};
