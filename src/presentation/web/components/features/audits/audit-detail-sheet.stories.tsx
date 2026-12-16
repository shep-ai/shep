import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';
import { AuditDetailSheet } from './audit-detail-sheet';
import { AGREEMENT, DISAGREEMENT, PENDING } from './audit-fixtures';

const meta: Meta<typeof AuditDetailSheet> = {
  title: 'Features/Audits/AuditDetailSheet',
  component: AuditDetailSheet,
  tags: ['autodocs'],
  args: { onAction: fn(), onRun: fn(), onClose: fn() },
};

export default meta;
type Story = StoryObj<typeof AuditDetailSheet>;

/** A disagreement that holds the merge and proposes a stricter rule. */
export const Default: Story = { args: { audit: DISAGREEMENT } };

/** The auditor agreed; nothing to apply. */
export const Agreement: Story = { args: { audit: AGREEMENT } };

/** Not audited yet: it can be run now. */
export const Empty: Story = { args: { audit: PENDING } };

/** An action is in flight. */
export const Loading: Story = { args: { audit: DISAGREEMENT, pending: true } };

/** Nothing selected: the sheet stays closed. */
export const Error: Story = { args: { audit: null } };
