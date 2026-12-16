import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  FLEET_BREAKER_TICK_MS,
  announceTripsRecordedElsewhere,
  createFleetBreakerWatcher,
  thenRunIsolated,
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

describe('announceTripsRecordedElsewhere (spec 152)', () => {
  const trip = (iso: string) => ({ trippedAt: iso, reason: 'r', trigger: 'consecutive_failures' });

  it('announces a trip another process recorded, once', async () => {
    const announce = vi.fn().mockResolvedValue(undefined);
    const evaluate = vi
      .fn()
      .mockResolvedValue({ recorded: false, openTrip: trip('2026-12-15T10:00:00.000Z') });
    const job = announceTripsRecordedElsewhere(evaluate, announce);

    await job();
    await job();

    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(trip('2026-12-15T10:00:00.000Z'));
  });

  it('does not re-announce a trip this process recorded and announced itself', async () => {
    const announce = vi.fn();
    const evaluate = vi
      .fn()
      .mockResolvedValueOnce({ recorded: true, openTrip: trip('2026-12-15T10:00:00.000Z') })
      .mockResolvedValue({ recorded: false, openTrip: trip('2026-12-15T10:00:00.000Z') });
    const job = announceTripsRecordedElsewhere(evaluate, announce);

    await job();
    await job();

    expect(announce).not.toHaveBeenCalled();
  });

  it('announces a later trip after an earlier one was acknowledged', async () => {
    const announce = vi.fn();
    const evaluate = vi
      .fn()
      .mockResolvedValueOnce({ recorded: false, openTrip: trip('2026-12-15T10:00:00.000Z') })
      .mockResolvedValueOnce({ recorded: false })
      .mockResolvedValueOnce({ recorded: false, openTrip: trip('2026-12-15T11:00:00.000Z') });
    const job = announceTripsRecordedElsewhere(evaluate, announce);

    await job();
    await job();
    await job();

    expect(announce).toHaveBeenCalledTimes(2);
  });
});

describe('thenRunIsolated (spec 155)', () => {
  it('runs the follow-up after the first job, in the same tick', async () => {
    const order: string[] = [];
    const tick = thenRunIsolated(
      async () => void order.push('breaker'),
      async () => void order.push('controller'),
      vi.fn()
    );
    await tick();
    expect(order).toEqual(['breaker', 'controller']);
  });

  it('reports a failing follow-up without failing the tick', async () => {
    const onError = vi.fn();
    const tick = thenRunIsolated(
      vi.fn().mockResolvedValue(undefined),
      vi.fn().mockRejectedValue(new Error('boom')),
      onError
    );
    await expect(tick()).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(new Error('boom'));
  });

  it('skips the follow-up when the first job fails, and lets that error reach the tick', async () => {
    const next = vi.fn();
    const tick = thenRunIsolated(
      vi.fn().mockRejectedValue(new Error('breaker down')),
      next,
      vi.fn()
    );
    await expect(tick()).rejects.toThrow('breaker down');
    expect(next).not.toHaveBeenCalled();
  });
});
