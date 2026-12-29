/** What decides how a value is compared, and whether it can be typed at all. */
export type MysqlKind =
  | 'integer'
  | 'decimal'
  | 'float'
  | 'double'
  | 'date'
  | 'time'
  | 'datetime'
  | 'timestamp'
  | 'json'
  | 'set'
  | 'bytes'
  | 'unusable'
  | 'text';

const KINDS: readonly { pattern: RegExp; kind: MysqlKind }[] = [
  { pattern: /^(?:tiny|small|medium|big)?int\b|^year\b/, kind: 'integer' },
  { pattern: /^decimal\b/, kind: 'decimal' },
  { pattern: /^float\b/, kind: 'float' },
  { pattern: /^double\b/, kind: 'double' },
  { pattern: /^date$/, kind: 'date' },
  { pattern: /^time\b/, kind: 'time' },
  { pattern: /^datetime\b/, kind: 'datetime' },
  { pattern: /^timestamp\b/, kind: 'timestamp' },
  { pattern: /^json\b/, kind: 'json' },
  { pattern: /^set\b/, kind: 'set' },
  { pattern: /^(?:var)?binary\b|blob\b/, kind: 'bytes' },
  { pattern: /^(?:bit|vector|(?:multi)?(?:point|linestring|polygon)|geom\w*)\b/, kind: 'unusable' },
];

/** Takes the type as the server describes it, such as "decimal(10,2) unsigned". */
export function mysqlKindOf(type: string): MysqlKind {
  const lower = type.toLowerCase();
  // The values of an enum or a set can contain any word.
  return KINDS.find(({ pattern }) => pattern.test(lower.split("'")[0] ?? ''))?.kind ?? 'text';
}
