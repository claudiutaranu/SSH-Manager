import { z } from 'zod';

const objectIdSchema = z.strictObject({ $oid: z.string() });
const BYTES_OF_TIME = 4;
const RANDOM_BYTES = 8;
const MILLISECONDS_PER_SECOND = 1000;
const HEX = 16;
const MAX_SHOWN_LENGTH = 200;

/** Shorter for the usual kind. The others are shown in the exact notation of MongoDB. */
export function describeDocumentId(documentId: string): string {
  try {
    const { data } = objectIdSchema.safeParse(JSON.parse(documentId));
    if (data) return `ObjectId("${data.$oid}")`;
  } catch {
    // It is shown as it is.
  }
  return documentId.length > MAX_SHOWN_LENGTH ? `${documentId.slice(0, MAX_SHOWN_LENGTH)}…` : documentId;
}

/**
 * The _id is there before the document is sent. When the answer gets lost and the same text is saved
 * again, the database finds the _id twice and refuses, instead of keeping two documents.
 */
export function writeNewDocument(): string {
  const seconds = Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
  const random = crypto.getRandomValues(new Uint8Array(RANDOM_BYTES));
  const time = seconds.toString(HEX).padStart(BYTES_OF_TIME * 2, '0');
  const rest = [...random].map((byte) => byte.toString(HEX).padStart(2, '0')).join('');
  return `{\n  _id: ObjectId("${time}${rest}"),\n  \n}`;
}
