/**
 * TableFormatter Unit Tests
 *
 * Tests for the clean text-based settings display.
 */

import { stripVTControlCharacters } from 'node:util';
import { describe, it, expect } from 'vitest';

import { TableFormatter } from '../../../../../src/presentation/cli/ui/tables.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import { DEFAULT_MODEL_ID } from '@/domain/shared/default-model.js';

describe('TableFormatter', () => {
  const sampleSettings = createDefaultSettings();

  describe('createSettingsTable()', () => {
    it('should return a string', () => {
      const result = TableFormatter.createSettingsTable(sampleSettings);

      expect(result).toBeTypeOf('string');
      expect(result.length).toBeGreaterThan(0);
    });

    it('should include all settings sections', () => {
      const result = TableFormatter.createSettingsTable(sampleSettings);

      expect(result).toContain('Agent');
      expect(result).toContain('Environment');
      expect(result).not.toContain('\n  User\n');
      expect(result).not.toContain('\n  System\n');
    });

    it('should include model values', () => {
      const result = TableFormatter.createSettingsTable(sampleSettings);

      expect(result).toContain(DEFAULT_MODEL_ID);
    });

    it('should show model under Agent section', () => {
      const result = TableFormatter.createSettingsTable(sampleSettings);

      expect(result).toContain('Model');
      expect(result).toContain(DEFAULT_MODEL_ID);
    });

    it('should show the effort as "agent default" when none is set', () => {
      const result = TableFormatter.createSettingsTable(sampleSettings);

      expect(result).toContain('Effort');
      expect(result).toContain('agent default');
    });

    it('should show the configured effort level', () => {
      const result = TableFormatter.createSettingsTable({
        ...sampleSettings,
        models: { ...sampleSettings.models, effort: 'xhigh' },
      });

      expect(result).toContain('xhigh');
      expect(result).not.toContain('agent default');
    });

    it('should include agent configuration', () => {
      const result = TableFormatter.createSettingsTable(sampleSettings);

      expect(result).toContain('claude-code');
      expect(result).toContain('session');
    });

    it('should include database metadata when provided', () => {
      const dbMeta = { path: '/home/test/.shep/data', size: '152.0 KB' };
      const result = TableFormatter.createSettingsTable(sampleSettings, dbMeta);

      expect(result).toContain('Database');
      expect(result).toContain('/home/test/.shep/data');
      expect(result).toContain('152.0 KB');
    });

    it('should omit database section when not provided', () => {
      const result = TableFormatter.createSettingsTable(sampleSettings);

      expect(result).not.toContain('Database');
    });

    it('should mask token when present', () => {
      const settingsWithToken = {
        ...sampleSettings,
        agent: { ...sampleSettings.agent, token: 'sk-secret-key' },
      };
      const result = TableFormatter.createSettingsTable(settingsWithToken);

      expect(result).not.toContain('sk-secret-key');
      expect(result).toContain('••••••••');
    });
  });

  describe('fleet section (spec 152)', () => {
    it('shows the breaker auto-pause as on by default', () => {
      // CI forces colour, so match the visible text rather than the styled string.
      const result = stripVTControlCharacters(
        TableFormatter.createSettingsTable(createDefaultSettings())
      );

      expect(result).toContain('Fleet Breaker');
      expect(result).toMatch(/Auto-pause\s+on \(default\)/);
    });

    it('shows an explicit off', () => {
      const settings = createDefaultSettings();
      settings.workflow.circuitBreakerAutoPauseQueue = false;

      expect(stripVTControlCharacters(TableFormatter.createSettingsTable(settings))).toMatch(
        /Auto-pause\s+off$/m
      );
    });
  });
});
