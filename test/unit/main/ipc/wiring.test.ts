import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { HandlerDependencies } from '@main/ipc/handler-types.js';
import { createRequestHandlers } from '@main/ipc/request-handlers.js';
import { standIn } from '@support/stand-in.js';

const sessionId = randomUUID();
const REF = { sessionId, loginId: randomUUID() };

describe('closing a connection', () => {
  it('waits until copies and queries have cleaned up through it', async () => {
    const steps: string[] = [];
    const copying = Promise.withResolvers<undefined>();
    const handlers = createRequestHandlers(
      standIn<HandlerDependencies>({
        transfers: { finish: () => copying.promise.then(() => void steps.push('copy cleaned up')) },
        databases: { close: () => Promise.resolve(void steps.push('queries stopped')) },
        sessions: { close: () => void steps.push('closed') },
      }),
    );

    const closing = handlers['session:close']({ sessionId });
    await vi.waitFor(() => {
      expect(steps).toEqual(['queries stopped']);
    });
    copying.resolve(undefined);
    await closing;

    expect(steps).toEqual(['queries stopped', 'copy cleaned up', 'closed']);
  });
});

describe('connecting', () => {
  const connectWith = (status: 'connected' | 'untrusted') => {
    const stopUnfinished = vi.fn(() => Promise.reject(new Error('still unreachable')));
    const result = { status, sessionId };
    const handlers = createRequestHandlers(
      standIn<HandlerDependencies>({
        connector: { connect: vi.fn().mockResolvedValue(result) },
        databases: { stopUnfinished },
      }),
    );
    return { stopUnfinished, result, connecting: handlers['session:connect']({ hostId: 'h1' }) };
  };

  it('stops what an earlier connection left running, and works even when that fails', async () => {
    const { stopUnfinished, result, connecting } = connectWith('connected');

    expect(await connecting).toEqual(result);
    expect(stopUnfinished).toHaveBeenCalledExactlyOnceWith(sessionId);
  });

  it('does nothing on a server that is not trusted yet', async () => {
    const { stopUnfinished, connecting } = connectWith('untrusted');

    await connecting;
    expect(stopUnfinished).not.toHaveBeenCalled();
  });
});

describe('files', () => {
  it('uploads what the user chose, and opens the home folder first', async () => {
    const upload = vi.fn().mockResolvedValue({ leftOut: 0 });
    const list = vi.fn().mockResolvedValue([]);
    const sftp = { homeDirectory: () => Promise.resolve('/home/deploy'), list };
    const handlers = createRequestHandlers(
      standIn<HandlerDependencies>({
        transfers: { upload },
        prompts: { chooseFiles: () => Promise.resolve(['/Users/me/a.txt']) },
        sessions: { files: vi.fn().mockResolvedValue(sftp) },
      }),
    );

    await handlers['files:upload']({ sessionId, directory: '/srv' });
    expect(upload).toHaveBeenCalledWith({ sessionId, directory: '/srv', localPaths: ['/Users/me/a.txt'] });
    expect(await handlers['files:list']({ sessionId, path: null })).toMatchObject({ path: '/home/deploy' });
    await handlers['files:list']({ sessionId, path: '/etc' });
    expect(list.mock.calls).toEqual([['/home/deploy'], ['/etc']]);
  });
});

describe('import and share', () => {
  it('does nothing when the user closes the system window', async () => {
    const open = vi.fn();
    const handlers = createRequestHandlers(
      standIn<HandlerDependencies>({
        prompts: { chooseImportFolder: () => Promise.resolve(null) },
        imports: { open },
        shares: { choose: () => Promise.resolve(null), save: () => Promise.resolve(false) },
      }),
    );

    expect(await handlers['import:open'](null)).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(await handlers['share:choose'](null)).toBeNull();
    const selection = { hostIds: [], includesSecrets: false, password: 'long enough for this' };
    expect(await handlers['share:save'](selection)).toEqual({ isSaved: false });
  });
});

describe('databases', () => {
  const PLACE = { ...REF, database: 'shop' };
  const TABLE = { ...PLACE, table: 'orders' };
  const FIND = { ...TABLE, query: { type: 'find', filter: '', sort: '' } } as const;

  it('are asked for exactly what the page wants, on the right server', async () => {
    const answer = (name: string) => vi.fn().mockResolvedValue(name);
    const databases = {
      overview: answer('overview'),
      tables: answer('tables'),
      schema: answer('schema'),
      structure: answer('structure'),
      rows: answer('rows'),
      query: answer('query'),
      documents: answer('documents'),
      exportTable: vi.fn().mockResolvedValue(1),
      exportQuery: vi.fn().mockResolvedValue(2),
      exportDocuments: vi.fn().mockResolvedValue(null),
    };
    const handlers = createRequestHandlers(standIn<HandlerDependencies>({ databases }));

    expect(await handlers['database:overview'](REF)).toBe('overview');
    expect(await handlers['database:tables'](PLACE)).toBe('tables');
    expect(databases.tables).toHaveBeenCalledWith(REF, 'shop');
    expect(await handlers['database:schema'](PLACE)).toBe('schema');
    expect(databases.schema).toHaveBeenCalledWith(REF, 'shop');
    expect(await handlers['database:structure'](TABLE)).toBe('structure');
    expect(await handlers['database:rows']({ ...TABLE, page: 0, sort: null })).toBe('rows');
    expect(await handlers['database:query']({ ...PLACE, sql: 'SELECT 1' })).toBe('query');
    expect(await handlers['database:documents']({ ...FIND, page: 0 })).toBe('documents');
    expect(await handlers['database:export-table'](TABLE)).toEqual({ rowCount: 1 });
    expect(await handlers['database:export-query']({ ...PLACE, sql: 'SELECT 1' })).toEqual({ rowCount: 2 });
    expect(await handlers['database:export-documents'](FIND)).toEqual({ rowCount: null });
  });
});

describe('changing a database', () => {
  const setUp = (changesEveryRow: boolean, answer: boolean) => {
    const pending = { changeId: randomUUID(), affectedRows: 3, milliseconds: 1 };
    const writer = {
      assertCanUndo: vi.fn().mockResolvedValue({ changesEveryRow }),
      runChange: vi.fn().mockResolvedValue(pending),
      saveChanges: vi.fn().mockResolvedValue(undefined),
    };
    const confirmEveryRow = vi.fn().mockResolvedValue(answer);
    const sqlWriterFor = vi.fn().mockReturnValue(writer);
    const handlers = createRequestHandlers(
      standIn<HandlerDependencies>({
        databases: { sqlWriterFor },
        prompts: { confirmEveryRow },
        sessions: { nameOf: () => '“shop” (deploy@192.0.2.1)' },
      }),
    );
    const run = () => handlers['database:run-change']({ ...REF, database: 'shop', sql: 'DELETE FROM a' });
    return { handlers, run, writer, pending, confirmEveryRow, sqlWriterFor };
  };

  it('asks in a system window before every row of a table is changed, and names the server', async () => {
    const refused = setUp(true, false);
    expect(await refused.run()).toBeNull();
    expect(refused.confirmEveryRow).toHaveBeenCalledWith('“shop” (deploy@192.0.2.1)');
    expect(refused.writer.runChange).not.toHaveBeenCalled();

    const accepted = setUp(true, true);
    expect(await accepted.run()).toEqual(accepted.pending);
    expect(accepted.writer.runChange).toHaveBeenCalledExactlyOnceWith({ database: 'shop', sql: 'DELETE FROM a' });
  });

  it('does not ask when the rows are named, and runs nothing that was not checked first', async () => {
    const { run, writer, pending, confirmEveryRow } = setUp(false, false);
    expect(await run()).toEqual(pending);
    expect(confirmEveryRow).not.toHaveBeenCalled();

    writer.assertCanUndo.mockRejectedValue(new Error('not possible'));
    await expect(run()).rejects.toThrow('not possible');
    expect(writer.runChange).toHaveBeenCalledOnce();
  });

  it('saves rows through the login they belong to', async () => {
    const { handlers, writer, sqlWriterFor } = setUp(false, false);
    const table = { ...REF, database: 'shop', table: 'orders' };
    const changes = [{ type: 'delete' as const, key: { id: '1' }, before: { id: '1' } }];

    expect(await handlers['database:save-changes']({ ...table, changes })).toBeNull();

    expect(sqlWriterFor).toHaveBeenCalledWith(table);
    expect(writer.saveChanges).toHaveBeenCalledWith(table, changes);
  });
});
