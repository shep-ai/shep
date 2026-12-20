import type { Meta, StoryObj } from '@storybook/react';
import { AuditsPageClient } from './audits-page-client';
import { AGREEMENT, DISAGREEMENT, EMPTY_SUMMARY, PENDING, SUMMARY } from './audit-fixtures';

const meta: Meta<typeof AuditsPageClient> = {
  title: 'Features/Audits/AuditsPageClient',
  component: AuditsPageClient,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<typeof AuditsPageClient>;

export const Default: Story = {
  args: { rows: [DISAGREEMENT, AGREEMENT, PENDING], summary: SUMMARY },
};

export const Disagreements: Story = {
  args: { rows: [DISAGREEMENT], summary: SUMMARY, onlyDisagreements: true },
};

export const Empty: Story = { args: { rows: [], summary: EMPTY_SUMMARY } };

export const Loading: Story = { args: { rows: [] } };

export const Error: Story = { args: { rows: [], loadError: 'SQLITE_BUSY: database is locked' } };
