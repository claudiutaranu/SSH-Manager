import {
  completed,
  type DatabaseChangeChannel,
  type HandlerDependencies,
  type RequestHandlers,
} from '../handler-types.js';

/** Every one of them is refused unless changes were allowed for this very login. */
export function createDatabaseChangeHandlers({
  databases,
  prompts,
  sessions,
}: HandlerDependencies): Pick<RequestHandlers, DatabaseChangeChannel> {
  return {
    'database:editable-table': (table) => databases.sqlWriterFor(table).editableTable(table),
    'database:preview-changes': async ({ changes, ...table }) => ({
      statements: await databases.sqlWriterFor(table).previewChanges(table, changes),
    }),
    'database:save-changes': ({ changes, ...table }) =>
      completed(databases.sqlWriterFor(table).saveChanges(table, changes)),
    'database:run-change': async ({ database, sql, ...ref }) => {
      const writer = databases.sqlWriterFor(ref);
      const { changesEveryRow } = await writer.assertCanUndo({ database, sql });
      if (changesEveryRow && !(await prompts.confirmEveryRow(sessions.nameOf(ref.sessionId)))) return null;
      return writer.runChange({ database, sql });
    },
    'database:finish-change': ({ changeId, isKept, ...ref }) =>
      completed(databases.sqlWriterFor(ref).finishChange(changeId, isKept)),
    'database:read-document': ({ documentId, ...table }) =>
      databases.documentWriterFor(table).readDocument(table, documentId),
    'database:save-document': async ({ documentId, version, text, ...table }) => ({
      documentId: await databases.documentWriterFor(table).saveDocument(table, { documentId, version, text }),
    }),
    'database:delete-document': ({ documentId, version, ...table }) =>
      completed(databases.documentWriterFor(table).deleteDocument(table, { documentId, version })),
  };
}
