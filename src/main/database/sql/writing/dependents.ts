import type { Dependent, Follower } from '@shared/database-changes.js';

/** Such a foreign key deletes or changes rows of `table` when a row of `target` is deleted. */
export type DependentLink = { table: string; target: string; effect: Dependent['effect'] };

/** Such a foreign key changes rows of `table` when `column` of `target` changes. */
export type FollowingLink = { table: string; target: string; column: string };

/** Changed rows take others with them in turn. The columns are always those of the first table. */
export function findFollowers(table: string, links: readonly FollowingLink[]): Follower[] {
  const found = new Map<string, Set<string>>();
  for (const first of links.filter(({ target }) => target === table)) {
    const reached = [first.table];
    // Grows while it is read.
    for (const target of reached) {
      found.set(target, (found.get(target) ?? new Set()).add(first.column));
      for (const link of links) if (link.target === target && !reached.includes(link.table)) reached.push(link.table);
    }
  }
  return [...found].map(([name, columns]) => ({ table: name, columns: [...columns] }));
}

/** Deleted rows take others with them in turn, and so on. A table comes at most once with each effect. */
export function findDependents(table: string, links: readonly DependentLink[]): Dependent[] {
  const found = new Map<string, Dependent>();
  const emptied = [table];
  // Grows while it is read.
  for (const target of emptied) {
    for (const link of links.filter((item) => item.target === target)) {
      found.set(`${link.effect} ${link.table}`, { table: link.table, effect: link.effect });
      if (link.effect === 'delete' && !emptied.includes(link.table)) emptied.push(link.table);
    }
  }
  return [...found.values()];
}
