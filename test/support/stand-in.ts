type DeepPartial<Value> = Value extends (...input: never[]) => unknown
  ? Value
  : { [Key in keyof Value]?: DeepPartial<Value[Key]> };

/** For a value whose type cannot be proved to the compiler, such as an answer looked up by its name. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller says what it is
export function pretend<Value>(value: unknown): Value {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the only place where a test pretends
  return value as Value;
}

/** Stands in for something large of which a test needs only a part. Using any other part fails the test. */
export function standIn<Value>(part: DeepPartial<Value>): Value {
  return pretend<Value>(part);
}
