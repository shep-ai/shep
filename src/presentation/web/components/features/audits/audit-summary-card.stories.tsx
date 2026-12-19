import type { Meta, StoryObj } from '@storybook/react';
import { AuditSummaryCard } from './audit-summary-card';
import { EMPTY_SUMMARY, SUMMARY } from './audit-fixtures';

const meta: Meta<typeof AuditSummaryCard> = {
  title: 'Features/Audits/AuditSummaryCard',
  component: AuditSummaryCard,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<typeof AuditSummaryCard>;

/** One disagreement in four audits, one merge held. */
export const Default: Story = { args: { summary: SUMMARY } };

/** The flag is on but nothing has been approved without a person yet. */
export const Empty: Story = { args: { summary: EMPTY_SUMMARY } };

export const Loading: Story = { args: { loading: true } };

export const Error: Story = { args: { error: 'SQLITE_BUSY: database is locked' } };
