import { nameAccount } from '@shared/database.js';
import { type DatabaseChangeChannel, type HandlerDependencies, type HandlersFor } from '../handler-types.js';

export function createDatabaseHandlers({
  databases,
  prompts,
}: HandlerDependencies): Omit<HandlersFor<'database'>, DatabaseChangeChannel> {
  return {
    'database:logins': ({ sessionId }) => databases.logins(sessionId),
    'database:save-login': async ({ sessionId, ...login }) => ({ id: await databases.saveLogin(sessionId, login) }),
    'database:forget-login': async (ref) => {
      const login = databases.logins(ref.sessionId).find(({ id }) => id === ref.loginId);
      if (login && !(await prompts.confirmForget(nameAccount(login)))) return { isForgotten: false };
      await databases.forgetLogin(ref);
      return { isForgotten: true };
    },
    'database:overview': (ref) => databases.overview(ref),
    'database:tables': ({ database, ...ref }) => databases.tables(ref, database),
    'database:rows': (page) => databases.rows(page),
    'database:structure': (table) => databases.structure(table),
    'database:schema': ({ database, ...ref }) => databases.schema(ref, database),
    'database:query': (query) => databases.query(query),
    'database:export-table': async (table) => ({ rowCount: await databases.exportTable(table) }),
    'database:documents': (request) => databases.documents(request),
    'database:export-documents': async (request) => ({ rowCount: await databases.exportDocuments(request) }),
    'database:export-query': async (query) => ({ rowCount: await databases.exportQuery(query) }),
  };
}
