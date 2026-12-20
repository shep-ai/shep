/**
 * `shep settings workflow --[no-]breaker-auto-pause` (spec 152).
 */

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { applyBreakerAutoPause } from '../../../../../../src/presentation/cli/commands/settings/workflow.command.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';

describe('applyBreakerAutoPause', () => {
  const workflow = { ...createDefaultSettings().workflow, maxParallelFeatures: 3 };

  it('leaves the workflow untouched when no flag was given', () => {
    expect(applyBreakerAutoPause(workflow, undefined)).toBe(workflow);
  });

  it('sets the switch on and off without dropping other workflow fields', () => {
    expect(applyBreakerAutoPause(workflow, true)).toEqual({
      ...workflow,
      circuitBreakerAutoPauseQueue: true,
    });
    expect(applyBreakerAutoPause(workflow, false)).toEqual({
      ...workflow,
      circuitBreakerAutoPauseQueue: false,
    });
  });
});
