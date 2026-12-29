import { z } from 'zod';

import { MAX_CHANGES_AT_ONCE } from '@shared/database-changes.js';
import { saveDatabaseLoginSchema } from '@shared/database.js';
import { isPasswordLongEnough } from '@shared/password-policy.js';
import { usernameSchema, labelSchema, hostInputSchema, keyInputSchema } from '@shared/host-input.js';
import type { Channel, RequestMap } from '@shared/ipc-contract.js';

const MAX_TERMINAL_CELLS = 1000;

const MAX_IMPORT_ITEMS = 10_000;
const MAX_LOG_LENGTH = 20_000;
const MAX_TEXT_LENGTH = 20 * 1024 * 1024;
const MAX_VERSION_LENGTH = 100;
/** MySQL allows 64 characters. */
const MAX_NAME_LENGTH = 256;
const MAX_SQL_LENGTH = 1024 * 1024;
const MAX_PAGE = 1_000_000_000;
const MAX_FILES = 500;

const importIds = z.array(z.string().max(40)).max(MAX_IMPORT_ITEMS);
const nothing = z.null();
const id = z.strictObject({ id: z.uuid() });
const secret = z.string().min(1).max(1024);
const sessionId = z.uuid();
const path = z.string().min(1).max(4096);
const paths = z.array(path).min(1).max(MAX_FILES);
const cells = z.int().min(1).max(MAX_TERMINAL_CELLS);
const name = z.string().min(1).max(MAX_NAME_LENGTH);
const databaseRef = { sessionId, loginId: z.uuid() };
const table = { ...databaseRef, database: name, table: name };
const query = z.strictObject({ ...databaseRef, database: name.nullable(), sql: z.string().min(1).max(MAX_SQL_LENGTH) });
const cell = z.string().max(MAX_TEXT_LENGTH).nullable();
const rowValues = z.record(name, cell);
const rowChange = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('update'), key: rowValues, before: rowValues, after: rowValues }),
  z.strictObject({ type: z.literal('insert'), values: rowValues }),
  z.strictObject({ type: z.literal('delete'), key: rowValues, before: rowValues }),
]);
const tableChanges = z.strictObject({ ...table, changes: z.array(rowChange).min(1).max(MAX_CHANGES_AT_ONCE) });
const documentId = z.string().min(1).max(MAX_SQL_LENGTH);
const version = z.string().max(MAX_VERSION_LENGTH);
const documentText = z.string().max(MAX_SQL_LENGTH);
const documentQuery = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('find'), filter: documentText, sort: documentText }),
  z.strictObject({ type: z.literal('aggregate'), pipeline: documentText }),
]);
const terminalDimensions = z.strictObject({ sessionId, columns: cells, rows: cells });

export const requestSchemas: { [C in Channel]: z.ZodType<RequestMap[C]> } = {
  'vault:status': nothing,
  'vault:create': z.strictObject({ password: secret }),
  'vault:unlock': z.strictObject({ password: secret }),
  'vault:recover': z.strictObject({ recoveryKey: secret, password: secret }),
  'vault:change-password': z.strictObject({ currentPassword: secret, newPassword: secret }),
  'vault:lock': nothing,
  'vault:reveal-file': nothing,
  'vault:touch-id-status': nothing,
  'vault:touch-id-enable': nothing,
  'vault:touch-id-disable': nothing,
  'vault:touch-id-unlock': nothing,
  'inventory:read': nothing,
  'inventory:save-host': hostInputSchema,
  'inventory:delete-host': id,
  'inventory:reveal-password': id,
  'inventory:save-key': keyInputSchema,
  'inventory:delete-key': id,
  'inventory:rename-key': z.strictObject({ id: z.uuid(), label: labelSchema }),
  'inventory:copy-public-key': id,
  'inventory:merge-key': id,
  'inventory:create-group': z.strictObject({ label: labelSchema }),
  'inventory:rename-group': z.strictObject({ id: z.uuid(), label: labelSchema }),
  'inventory:delete-group': id,
  'inventory:move-host': z.strictObject({ hostId: z.uuid(), groupId: z.uuid().or(z.literal('')) }),
  'import:open': nothing,
  'import:apply': z.strictObject({
    hostIds: importIds,
    keyIds: importIds,
    groups: z.array(z.string().max(200)).max(MAX_IMPORT_ITEMS),
    defaultUsername: usernameSchema.or(z.literal('')),
  }),
  'import:cancel': nothing,
  'share:save': z.strictObject({
    hostIds: z.array(z.uuid()).min(1).max(MAX_IMPORT_ITEMS),
    includesSecrets: z.boolean(),
    password: secret.refine(isPasswordLongEnough),
  }),
  'share:choose': nothing,
  'share:open': z.strictObject({ password: secret }),
  'session:connect': z.strictObject({ hostId: z.uuid() }),
  'session:trust': z.strictObject({ hostId: z.uuid(), fingerprint: z.string() }),
  'session:close': z.strictObject({ sessionId }),
  'session:copy-log': z.strictObject({ text: z.string().max(MAX_LOG_LENGTH) }),
  'terminal:open': terminalDimensions,
  'terminal:write': z.strictObject({ sessionId, data: z.string() }),
  'terminal:resize': terminalDimensions,
  'terminal:acknowledge': z.strictObject({ sessionId, bytes: z.int().nonnegative() }),
  'files:list': z.strictObject({ sessionId, path: path.nullable() }),
  'files:list-local': z.strictObject({ path: path.nullable() }),
  'files:send': z.strictObject({ sessionId, localPaths: paths, directory: path }),
  'files:receive': z.strictObject({ sessionId, remotePaths: paths, localDirectory: path }),
  'files:stop': z.strictObject({ sessionId }),
  'files:read-text': z.strictObject({ sessionId, path }),
  'files:save-text': z.strictObject({
    sessionId,
    path,
    content: z.string().max(MAX_TEXT_LENGTH),
    expectedVersion: z.string().max(MAX_VERSION_LENGTH).nullable(),
  }),
  'files:upload': z.strictObject({ sessionId, directory: path }),
  'files:download': z.strictObject({ sessionId, path }),
  'files:create-directory': z.strictObject({ sessionId, path }),
  'files:rename': z.strictObject({ sessionId, from: path, to: path }),
  'database:logins': z.strictObject({ sessionId }),
  'database:save-login': saveDatabaseLoginSchema,
  'database:forget-login': z.strictObject(databaseRef),
  'database:overview': z.strictObject(databaseRef),
  'database:tables': z.strictObject({ ...databaseRef, database: name }),
  'database:rows': z.strictObject({
    ...table,
    page: z.int().nonnegative().max(MAX_PAGE),
    sort: z.strictObject({ column: name, isDescending: z.boolean() }).nullable(),
  }),
  'database:structure': z.strictObject(table),
  'database:schema': z.strictObject({ ...databaseRef, database: name }),
  'database:query': query,
  'database:documents': z.strictObject({ ...table, query: documentQuery, page: z.int().nonnegative().max(MAX_PAGE) }),
  'database:export-documents': z.strictObject({ ...table, query: documentQuery }),
  'database:export-table': z.strictObject(table),
  'database:export-query': query,
  'database:editable-table': z.strictObject(table),
  'database:preview-changes': tableChanges,
  'database:save-changes': tableChanges,
  'database:run-change': query,
  'database:finish-change': z.strictObject({ ...databaseRef, changeId: z.uuid(), isKept: z.boolean() }),
  'database:read-document': z.strictObject({ ...table, documentId }),
  'database:save-document': z.strictObject({
    ...table,
    documentId: documentId.nullable(),
    version: version.nullable(),
    text: z.string().max(MAX_TEXT_LENGTH),
  }),
  'database:delete-document': z.strictObject({ ...table, documentId, version }),
  'files:delete': z.strictObject({ sessionId, path, type: z.enum(['directory', 'file', 'link', 'other']) }),
};

export const droppedFilesSchema = z.strictObject({
  sessionId,
  directory: path,
  localPaths: z.array(path).max(MAX_FILES),
});
