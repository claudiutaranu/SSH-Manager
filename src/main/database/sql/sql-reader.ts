import {
  ROWS_PER_PAGE,
  type DatabaseOverview,
  type DatabaseRef,
  type DatabaseResult,
  type DatabaseSchema,
  type DatabaseTable,
  type RowSort,
  type SqlEngine,
  type TableName,
  type TablePage,
  type TableStructure,
} from '@shared/database.js';
import { quoteName, toSqlName } from '@shared/sql-names.js';
import { writeWholeFile } from '../../files/write-whole-file.js';
import { EXPORT_SECONDS, type DatabaseReader, type ReaderOptions } from '../database-reader.js';
import { shorten } from '../shorten.js';
import { BYTE_ORDER_MARK, toCsvLine } from './csv.js';
import { DatabaseClient } from './database-client.js';
import { PAGE_ALIAS, type Ask, type Dialect } from './dialect.js';
import { ENGINES } from './engines.js';
import { readSchema } from './read-schema.js';

export type SqlQuery = { database: string | null; sql: string };

const QUERY_SECONDS = 30;
const MAX_ROWS = 500;
/** A longer text is shown only in part. */
export const MAX_CELL_LENGTH = 20_000;
const MAX_RESULT_LENGTH = 20_000_000;

/** Reads MySQL, MariaDB and PostgreSQL. */
export class SqlReader implements DatabaseReader {
  private readonly dialect: Dialect;
  private readonly client: DatabaseClient;
  private readonly exporting = new Set<DatabaseClient>();

  constructor(
    private readonly engine: SqlEngine,
    private readonly options: ReaderOptions,
  ) {
    this.dialect = ENGINES[engine].dialect;
    this.client = this.createClient();
  }

  async check(): Promise<void> {
    await this.query({ sql: 'SELECT 1', database: null });
  }

  overview(): Promise<DatabaseOverview> {
    return this.dialect.overview(this.askerFor(null));
  }

  tables(database: string): Promise<DatabaseTable[]> {
    return this.dialect.tables(this.askerFor(database), database);
  }

  structure({ database, table }: TableName): Promise<TableStructure> {
    return this.dialect.structure(this.askerFor(database), { database, table });
  }

  schema(database: string): Promise<DatabaseSchema> {
    const ask = this.askerFor(database);
    return readSchema(async (sql) => (await ask(sql, Number.POSITIVE_INFINITY)).rows, this.dialect);
  }

  async rows({ database, table, page, sort }: Omit<TablePage, keyof DatabaseRef>): Promise<DatabaseResult> {
    const ask = this.askerFor(database);
    const order = await this.pageOrder(ask, { database, table }, sort);
    // One row more than a page tells whether there is a next one.
    const limit = `LIMIT ${ROWS_PER_PAGE + 1} OFFSET ${page * ROWS_PER_PAGE}`;
    const name = toSqlName(this.engine, { database, table });
    return ask(`SELECT * FROM ${name} AS ${PAGE_ALIAS} ${order} ${limit}`, ROWS_PER_PAGE);
  }

  async query(query: SqlQuery, maxRows = MAX_ROWS): Promise<DatabaseResult> {
    const startedAt = performance.now();
    const result: DatabaseResult = { columns: [], rows: [], isCut: false, milliseconds: 0, shortenedCells: [] };
    let length = 0;
    await this.client.read({
      ...query,
      timeLimitSeconds: QUERY_SECONDS,
      ...(Number.isFinite(maxRows) && { rowLimit: maxRows + 1 }),
      onColumns: (columns) => {
        result.columns = columns;
      },
      onRow: (cells) => {
        if (length > MAX_RESULT_LENGTH || result.rows.length >= maxRows) {
          // Normally this is the last row. Stopping before the end costs a new connection, so one is let through.
          const isFirstExtra = !result.isCut;
          result.isCut = true;
          return isFirstExtra && length <= MAX_RESULT_LENGTH;
        }
        const row = cells.map((cell, column) => {
          if (cell === null || cell.length <= MAX_CELL_LENGTH) return cell;
          result.shortenedCells.push([result.rows.length, column]);
          return shorten(cell, MAX_CELL_LENGTH);
        });
        length += row.reduce((sum, cell) => sum + (cell?.length ?? 0), 0);
        result.rows.push(row);
        return true;
      },
    });
    return { ...result, milliseconds: Math.round(performance.now() - startedAt) };
  }

  selectAll(name: TableName): SqlQuery {
    return { database: name.database, sql: `SELECT * FROM ${toSqlName(this.engine, name)}` };
  }

  /** Runs the query without the limits of the screen. Answers with the number of rows. */
  async exportCsv(query: SqlQuery, path: string): Promise<number> {
    // A connection of its own, so tables can still be opened during a long export.
    const client = this.createClient();
    this.exporting.add(client);
    let rowCount = 0;
    try {
      await writeWholeFile(path, async (write) => {
        let heading = BYTE_ORDER_MARK;
        await client.read({
          ...query,
          timeLimitSeconds: EXPORT_SECONDS,
          hasWholeBytes: true,
          onColumns: (columns) => {
            heading += toCsvLine(columns.map(({ name }) => name));
          },
          onRow: async (cells) => {
            await write(heading + toCsvLine(cells));
            heading = '';
            rowCount += 1;
            return true;
          },
        });
        await write(heading);
      });
      return rowCount;
    } finally {
      this.exporting.delete(client);
      void client.dispose();
    }
  }

  async dispose(): Promise<void> {
    await Promise.all([this.client, ...this.exporting].map((client) => client.dispose()));
  }

  /**
   * Rows that are equal in the sorted column have no fixed order, so some would be shown twice and
   * others never. The primary key settles it, and without one the whole row.
   */
  private async pageOrder(ask: Ask, name: TableName, sort: RowSort | null): Promise<string> {
    const primaryKey = (await this.dialect.primaryKey(ask, name)).map((column) => quoteName(this.engine, column));
    const sorted = sort ? [quoteName(this.engine, sort.column)] : [];
    const settled = primaryKey.length > 0 || !sort ? primaryKey : await this.dialect.wholeRow(ask, name);
    const direction = sort?.isDescending === true ? 'DESC' : 'ASC';
    const order = [...new Set([...sorted, ...settled])].map((expression) => `${expression} ${direction}`);
    return order.length === 0 ? '' : `ORDER BY ${order.join(', ')}`;
  }

  private askerFor(database: string | null): Ask {
    return (sql, maxRows) => this.query({ database, sql }, maxRows);
  }

  private createClient(): DatabaseClient {
    return new DatabaseClient({ ...this.options, connect: ENGINES[this.engine].connect });
  }
}
