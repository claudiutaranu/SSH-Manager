export type TransferSample = { at: number; transferred: number };
export type TransferRate = { bytesPerSecond: number; secondsLeft: number };

/** Long enough to be steady, short enough to follow a network that slows down. */
const WINDOW_MS = 4000;
/** Earlier than this the first numbers jump around too much to be useful. */
const MIN_ELAPSED_MS = 500;
const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

/** Keeps the samples of the last few seconds. A count that goes back means that a new file started. */
export function addSample(samples: readonly TransferSample[], sample: TransferSample): TransferSample[] {
  const last = samples.at(-1);
  if (last && sample.transferred < last.transferred) return [sample];
  return [...samples.filter(({ at }) => sample.at - at <= WINDOW_MS), sample];
}

/** Null while there is too little to go by. */
export function measureRate(samples: readonly TransferSample[], total: number): TransferRate | null {
  const first = samples.at(0);
  const last = samples.at(-1);
  if (!first || !last || last.at - first.at < MIN_ELAPSED_MS) return null;
  const bytesPerSecond = ((last.transferred - first.transferred) / (last.at - first.at)) * MILLISECONDS_PER_SECOND;
  if (bytesPerSecond <= 0) return null;
  return { bytesPerSecond, secondsLeft: Math.ceil((total - last.transferred) / bytesPerSecond) };
}

/** "45 s", "2 min 5 s" or "1 h 10 min". */
export function formatDuration(seconds: number): string {
  if (seconds < SECONDS_PER_MINUTE) return `${seconds} s`;
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min ${seconds % SECONDS_PER_MINUTE} s`;
  return `${Math.floor(minutes / MINUTES_PER_HOUR)} h ${minutes % MINUTES_PER_HOUR} min`;
}
