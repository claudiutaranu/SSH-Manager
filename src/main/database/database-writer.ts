import type { TableName } from '@shared/database.js';
import type { EditableDocument, EditableTable, PendingChange, RowChange } from '@shared/database-changes.js';

/**
 * Changes a database, through a connection of its own that is opened only for that. Everything that
 * reads goes on through connections on which the server itself refuses changes.
 */
export type SqlWriter = {
  editableTable: (name: TableName) => Promise<EditableTable>;
  previewChanges: (name: TableName, changes: readonly RowChange[]) => Promise<string[]>;
  /** All of them or none. */
  saveChanges: (name: TableName, changes: readonly RowChange[]) => Promise<void>;
  /** Refuses everything but one INSERT, UPDATE, DELETE or REPLACE. Never runs anything. */
  assertCanUndo: (query: { database: string | null; sql: string }) => Promise<{ changesEveryRow: boolean }>;
  /** Stays undecided until it is finished, or its time is over and it is undone. */
  runChange: (query: { database: string | null; sql: string }) => Promise<PendingChange>;
  finishChange: (changeId: string, isKept: boolean) => Promise<void>;
  /** Undoes what is undecided. Never fails. */
  dispose: () => Promise<void>;
};

export type DocumentWriter = {
  readDocument: (name: TableName, documentId: string) => Promise<EditableDocument>;
  /** Answers with the id. */
  saveDocument: (
    name: TableName,
    document: { documentId: string | null; version: string | null; text: string },
  ) => Promise<string>;
  deleteDocument: (name: TableName, document: { documentId: string; version: string }) => Promise<void>;
  /** Never fails. */
  dispose: () => Promise<void>;
};
