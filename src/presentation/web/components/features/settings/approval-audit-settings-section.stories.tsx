import type { Meta, StoryObj } from '@storybook/react';
import { GuardrailTighteningPolicy } from '@shepai/core/domain/generated/output';
import { ApprovalAuditSettingsSection } from './approval-audit-settings-section';

const meta: Meta<typeof ApprovalAuditSettingsSection> = {
  title: 'Features/Settings/ApprovalAuditSettingsSection',
  component: ApprovalAuditSettingsSection,
  tags: ['autodocs'],
  args: { saveSettings: async () => ({ success: true }) },
};

export default meta;
type Story = StoryObj<typeof ApprovalAuditSettingsSection>;

/** Never configured: every default. */
export const Default: Story = {};

/** A stricter install that applies high-severity tightenings itself. */
export const Configured: Story = {
  args: {
    approvalAudit: {
      sampleRate: 0.5,
      maxAuditsPerDay: 50,
      auditorModel: 'claude-sonnet-4-6',
      holdMergeOnDisagreement: true,
      tighteningPolicy: GuardrailTighteningPolicy.ApplyTightening,
    },
  },
};

/** Saving never finishes, so the saving state stays visible. */
export const Loading: Story = { args: { saveSettings: () => new Promise(() => undefined) } };

/** Saving fails. */
export const Error: Story = {
  args: { saveSettings: async () => ({ success: false, error: 'SQLITE_BUSY' }) },
};

/** No stored value at all. */
export const Empty: Story = { args: { approvalAudit: undefined } };
