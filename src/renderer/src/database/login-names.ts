import { nameAccount, type DatabaseEngine, type DatabaseLoginSummary } from '@shared/database.js';

export const PRODUCTS: Record<DatabaseEngine, string> = {
  mysql: 'MySQL',
  postgresql: 'PostgreSQL',
  mongodb: 'MongoDB',
};

/** The product alone is enough, unless this host has two of the same kind. */
export function nameLogin(login: DatabaseLoginSummary, all: readonly DatabaseLoginSummary[]): string {
  const { id, engine, database } = login;
  const product = PRODUCTS[engine];
  if (all.every((other) => other.id === id || other.engine !== engine)) return product;
  return `${product} · ${nameAccount(login)}${database === '' ? '' : `/${database}`}`;
}
