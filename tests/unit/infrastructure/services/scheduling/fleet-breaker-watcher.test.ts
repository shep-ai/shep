import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  FLEET_BREAKER_TICK_MS,
  createFleetBreakerWatcher,
} from '@/infrastructure/services/scheduling/fleet-breaker-watcher.js';

describe('createFleetBreakerWatcher (spec 152)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('ticks every minute — well inside the 15-minute breaker window', () => {
    expect(FLEET_BREAKER_TICK_MS).toBe(60_000);
  });

  it('runs the breaker evaluation every tick', async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const watcher = createFleetBreakerWatcher(run, vi.fn());

    watcher.start();
    await vi.advanceTimersByTimeAsync(FLEET_BREAKER_TICK_MS * 2);

    expect(run).toHaveBeenCalledTimes(2);
    watcher.stop();
  });

  it('never stacks a slow evaluation behind itself', async () => {
    let finish: () => void = () => undefined;
    const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const watcher = createFleetBreakerWatcher(run, vi.fn());

    watcher.start();
    await vi.advanceTimersByTimeAsync(FLEET_BREAKER_TICK_MS * 3);
    expect(run).toHaveBeenCalledTimes(1);

    finish();
    await vi.advanceTimersByTimeAsync(FLEET_BREAKER_TICK_MS);
    expect(run).toHaveBeenCalledTimes(2);
    watcher.stop();
  });

  it('reports a failing evaluation and keeps ticking', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('db locked')).mockResolvedValue(undefined);
    const onError = vi.fn();
    const watcher = createFleetBreakerWatcher(run, onError);

    watcher.start();
    await vi.advanceTimersByTimeAsync(FLEET_BREAKER_TICK_MS * 2);

    expect(onError).toHaveBeenCalledWith(new Error('db locked'));
    expect(run).toHaveBeenCalledTimes(2);
    watcher.stop();
    expect(watcher.isRunning()).toBe(false);
  });
});
