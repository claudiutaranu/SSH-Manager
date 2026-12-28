import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startAutoLock } from '@main/app/auto-lock.js';

const system = vi.hoisted(() => ({ idleSeconds: 0, listeners: new Map<string, () => void>() }));
vi.mock('electron', () => ({
  powerMonitor: {
    on: (event: string, listener: () => void) => system.listeners.set(event, listener),
    removeListener: (event: string) => system.listeners.delete(event),
    getSystemIdleTime: () => system.idleSeconds,
  },
}));

const A_MINUTE_MS = 60_000;

describe('startAutoLock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    system.idleSeconds = 0;
    system.listeners.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('locks after 15 minutes without the keyboard and mouse, not earlier', () => {
    const lock = vi.fn();
    startAutoLock(lock);

    system.idleSeconds = 14 * 60;
    vi.advanceTimersByTime(A_MINUTE_MS);
    expect(lock).not.toHaveBeenCalled();
    system.idleSeconds = 15 * 60;
    vi.advanceTimersByTime(A_MINUTE_MS);
    expect(lock).toHaveBeenCalled();
  });

  it('locks at once when the computer sleeps or its screen is locked', () => {
    const lock = vi.fn();
    startAutoLock(lock);

    system.listeners.get('suspend')?.();
    system.listeners.get('lock-screen')?.();

    expect(lock).toHaveBeenCalledTimes(2);
  });

  it('leaves nothing running behind', () => {
    const lock = vi.fn();
    startAutoLock(lock)();

    system.idleSeconds = 60 * 60;
    vi.advanceTimersByTime(A_MINUTE_MS);

    expect(lock).not.toHaveBeenCalled();
    expect(system.listeners.size).toBe(0);
  });
});
