/**
 * EvaluateFleetBreakerUseCase with the breaker policy disabled (spec 152).
 *
 * The thresholds are not user-configurable yet, so the disabled policy is
 * reached by replacing the domain resolver.
 */

import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { BreakerEvaluationSource } from '@/domain/generated/output.js';
import { createMockSettingsRepository } from '../../../../helpers/settings-repository.mock.js';
import { createMockFleetRepository } from '../../../../helpers/fleet-repository.mock.js';
import type * as FleetBreaker from '@/domain/shared/fleet-breaker.js';

vi.mock('@/domain/shared/fleet-breaker.js', async (importOriginal) => {
  const original = await importOriginal<typeof FleetBreaker>();
  return {
    ...original,
    resolveCircuitBreakerSettings: () => ({
      ...original.DEFAULT_CIRCUIT_BREAKER_SETTINGS,
      enabled: false,
    }),
  };
});

describe('EvaluateFleetBreakerUseCase — disabled policy', () => {
  it('reads no metrics and writes nothing', async () => {
    const { EvaluateFleetBreakerUseCase } = await import(
      '@/application/use-cases/fleet/evaluate-fleet-breaker.use-case.js'
    );
    const settingsRepo = createMockSettingsRepository({
      load: vi.fn().mockResolvedValue({ workflow: {} }),
    });
    const fleetRepo = createMockFleetRepository();
    const useCase = new EvaluateFleetBreakerUseCase(
      settingsRepo,
      fleetRepo,
      { notify: vi.fn() },
      { record: vi.fn() },
      { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    );

    const result = await useCase.execute({ source: BreakerEvaluationSource.Daemon });

    expect(result).toEqual({ tripped: false, recorded: false, paused: false });
    expect(fleetRepo.getConsecutiveFailures).not.toHaveBeenCalled();
    expect(settingsRepo.recordBreakerTrip).not.toHaveBeenCalled();
  });
});
