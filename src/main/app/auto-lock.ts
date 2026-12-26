import { powerMonitor } from 'electron';

const IDLE_LIMIT_SECONDS = 15 * 60;
const CHECK_INTERVAL_MS = 30_000;

/** Locks on sleep, on screen lock and after 15 minutes without any keyboard or mouse use. */
export function startAutoLock(lock: () => void): () => void {
  powerMonitor.on('suspend', lock);
  powerMonitor.on('lock-screen', lock);
  const timer = setInterval(() => {
    if (powerMonitor.getSystemIdleTime() >= IDLE_LIMIT_SECONDS) lock();
  }, CHECK_INTERVAL_MS);
  return () => {
    clearInterval(timer);
    powerMonitor.removeListener('suspend', lock);
    powerMonitor.removeListener('lock-screen', lock);
  };
}
