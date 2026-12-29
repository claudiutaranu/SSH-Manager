import type { Document } from 'mongodb';

import { AppError } from '../../app-error.js';
import {
  canBeSent,
  isSame,
  toSendable,
  joinDocument,
  toStored,
  typeNameOf,
  type StoredDocument,
  type StoredField,
} from './bson-tree.js';
import { parseShellTree, type TypedDocument } from './parse-shell-tree.js';
import { explain } from './read-query.js';
import { rebuildDocument } from './rebuild-value.js';

/** The filter finds the document only while everything that changes is still as it was. */
export type ExactChange = { filter: Document; update: Document };

const ID = '_id';
/** A dot leads into an object, and a dollar sign starts a command. */
const AMBIGUOUS_NAME = /^$|^\$|\.|\uFFFD/;

function refuse(message: string, cause?: unknown): AppError {
  return new AppError('DATABASE_CHANGE_REFUSED', message, { cause });
}

function parseDocument(text: string): TypedDocument {
  let value;
  try {
    value = parseShellTree(text);
  } catch (error) {
    throw refuse(`The document is not valid. ${explain(error, text)}`, error);
  }
  if (value.kind === 'document') return value;
  throw refuse('A document is written between braces, like { status: "new" }');
}

function readFields(text: string, originals: readonly StoredField[]): readonly StoredField[] {
  const typed = parseDocument(text);
  try {
    return rebuildDocument(typed, originals).fields;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw refuse(`The document is not valid. ${explain(error, text)}`, error);
  }
}

function assertPlainName(name: string): void {
  if (!AMBIGUOUS_NAME.test(name)) return;
  throw refuse(`The field "${name}" cannot be changed here, because of its name. Nothing was saved`);
}

/** Expressions tell a missing field from null, and a list from its items. A plain filter does not. */
function isUnchanged({ name, value }: StoredField): Document[] {
  assertPlainName(name);
  const type = { $eq: [{ $type: `$${name}` }, typeNameOf(value)] };
  // Numbers of different types are equal for the server, so the type is compared too.
  return canBeSent(value) ? [type, { $eq: [`$${name}`, { $literal: toSendable(value) }] }] : [type];
}

function isStillMissing(name: string): Document {
  assertPlainName(name);
  return { $eq: [{ $type: `$${name}` }, 'missing'] };
}

function findId({ fields }: StoredDocument): StoredField {
  const id = fields.find(({ name }) => name === ID);
  if (id && canBeSent(id.value)) return id;
  throw refuse('This document has an _id that cannot be handled here');
}

/** With $eq, so an _id that looks like { $gt: "" } is only a value. */
function writeFilter(id: StoredField, conditions: readonly Document[]): Document {
  return { _id: { $eq: toSendable(id.value) }, $expr: { $and: [...isUnchanged(id), ...conditions] } };
}

function assertSameOrder(before: readonly string[], after: readonly string[]): void {
  const kept = after.filter((name) => before.includes(name));
  const expected = before.filter((name) => after.includes(name));
  if (kept.every((name, index) => name === expected[index])) return;
  throw refuse('The order of the fields cannot be changed here. Nothing was saved');
}

function assertCanBeSent({ name, value }: StoredField): void {
  if (canBeSent(value)) return;
  throw refuse(`The field "${name}" holds an old kind of value that cannot be changed here. Nothing was saved`);
}

/** Null when nothing is different. Only fields that are different are sent to the server at all. */
export function planUpdate(stored: StoredDocument, text: string): ExactChange | null {
  const names = stored.fields.map(({ name }) => name);
  const known = new Map(stored.fields.map(({ name, value }) => [name, value]));
  if (known.size !== names.length)
    throw refuse('This document holds the same field twice, so it cannot be edited here');
  const id = findId(stored);
  const typed = readFields(text, stored.fields);
  const typedNames = typed.map(({ name }) => name);
  const added = typed.filter(({ name, value }) => {
    const before = known.get(name);
    return !before || !isSame(value, before);
  });
  const removed = names.filter((name) => !typedNames.includes(name));
  const changedNames = [...added.map(({ name }) => name), ...removed];
  if (changedNames.includes(ID)) throw refuse('The _id of a document cannot be changed. Nothing was saved');
  assertSameOrder(names, typedNames);
  if (changedNames.length === 0) return null;

  const conditions = changedNames.flatMap((name) => {
    const before = known.get(name);
    if (!before) return [isStillMissing(name)];
    assertCanBeSent({ name, value: before });
    return isUnchanged({ name, value: before });
  });
  added.forEach(assertCanBeSent);
  const set = new Map(added.map(({ name, value }) => [name, toSendable(value)]));
  const unset = new Map(removed.map((name) => [name, '']));
  const update = { ...(set.size > 0 && { $set: set }), ...(unset.size > 0 && { $unset: unset }) };
  return { filter: writeFilter(id, conditions), update };
}

/** Finds the document only while it is exactly as it was. */
export function planDelete(stored: StoredDocument): Document {
  const conditions = canBeSent(stored)
    ? [{ $eq: ['$$ROOT', { $literal: toSendable(stored) }] }]
    : stored.fields.flatMap(isUnchanged);
  return writeFilter(findId(stored), conditions);
}

/** The _id comes first, and is made here when it is missing. */
export function planInsert(text: string, createId: () => unknown): StoredDocument {
  const typed = readFields(text, []);
  for (const { name } of typed) assertPlainName(name);
  const id = typed.find(({ name }) => name === ID) ?? { name: ID, value: toStored(createId()) };
  return joinDocument([id, ...typed.filter(({ name }) => name !== ID)]);
}
