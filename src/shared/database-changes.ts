import type { DatabaseCell, DatabaseRef, TableRef } from '@shared/database.js';

/** How long a change waits for "Keep" before it is undone. Its rows are locked for everyone else meanwhile. */
export const PENDING_CHANGE_SECONDS = 60;
export const MAX_CHANGES_AT_ONCE = 500;

export type EditableColumn = {
  name: string;
  type: string;
  isPrimary: boolean;
  isNullable: boolean;
  /** Left out of a new row, the server fills it in. */
  hasDefault: boolean;
  /** False for bytes, and for what the server works out itself. */
  isEditable: boolean;
};
/** Why the rows of a table cannot be changed here. */
export type EditObstacle =
  | 'view'
  /** Nothing would say for sure which row is meant. */
  | 'no-primary-key'
  /** Such as MyISAM: half of the changes could stay when the other half fails. */
  | 'no-transactions';
/** Rows of another table that a deleted row takes with it, or that lose their link to it. */
export type Dependent = { table: string; effect: 'delete' | 'unlink' };
/** Rows of another table that change together with one of these columns. */
export type Follower = { table: string; columns: string[] };
export type EditableTable = {
  columns: EditableColumn[];
  obstacle: EditObstacle | null;
  dependents: Dependent[];
  followers: Follower[];
};

/** By name of the column. Null is NULL, unlike an empty text. */
export type RowValues = Record<string, DatabaseCell>;
/**
 * `key` holds every column of the primary key. `before` is what the user saw, and at least the columns
 * that change. A long value is there as it was shown, with only its start. When the row on the server is different by now, nothing at all is saved.
 */
export type RowChange =
  | { type: 'update'; key: RowValues; before: RowValues; after: RowValues }
  /** Columns that are left out get their default. */
  | { type: 'insert'; values: RowValues }
  | { type: 'delete'; key: RowValues; before: RowValues };
export type TableChanges = TableRef & { changes: RowChange[] };

/** One INSERT, UPDATE or DELETE that was run, and is undone unless the user keeps it. */
export type PendingChange = { changeId: string; affectedRows: number; countsTwice: boolean; milliseconds: number };

/** The id is MongoDB's own exact notation of the _id. The version tells whether someone else changed it since. */
export type DocumentRef = TableRef & { documentId: string };
export type EditableDocument = { text: string; version: string };

export type DatabaseChangeRequests = {
  'database:editable-table': TableRef;
  'database:preview-changes': TableChanges;
  'database:save-changes': TableChanges;
  'database:run-change': DatabaseRef & { database: string | null; sql: string };
  'database:finish-change': DatabaseRef & { changeId: string; isKept: boolean };
  'database:read-document': DocumentRef;
  /** Without an id it is a new one. */
  'database:save-document': TableRef & { documentId: string | null; version: string | null; text: string };
  'database:delete-document': DocumentRef & { version: string };
};

export type DatabaseChangeResponses = {
  'database:editable-table': EditableTable;
  /** The commands that saving would run, as text to look at. */
  'database:preview-changes': { statements: string[] };
  /** Null when the user decided against it in the system window. */
  'database:run-change': PendingChange | null;
  'database:read-document': EditableDocument;
  'database:save-document': { documentId: string };
};
