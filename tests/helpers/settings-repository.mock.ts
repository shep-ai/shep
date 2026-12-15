/**
 * Settings Repository Mock
 *
 * One definition of the ISettingsRepository test double, so a new port method
 * is a one-line change here instead of an edit to every test that hand-writes
 * `{ initialize, load, update }` (LESSONS: "A port method addition should be a
 * one-line change, not fifteen").
 *
 * Tests that build their own literal spread this first and override what they
 * care about: `{ ...createMockSettingsRepository(), load: vi.fn()... }`.
 *
 * Defaults are the empty answers: no settings, writes succeed, and a breaker
 * trip write loses (records nothing) unless a test says otherwise.
 */

import { vi, type Mock } from 'vitest';
import type { ISettingsRepository } from '@/application/ports/output/repositories/settings.repository.interface.js';

/** Every ISettingsRepository method as a vitest mock. */
export type MockSettingsRepository = {
  [K in keyof ISettingsRepository]: Mock;
};

export function createMockSettingsRepository(
  overrides: Partial<MockSettingsRepository> = {}
): MockSettingsRepository {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    load: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockResolvedValue(undefined),
    recordBreakerTrip: vi.fn().mockResolvedValue(false),
    ...overrides,
  };
}
