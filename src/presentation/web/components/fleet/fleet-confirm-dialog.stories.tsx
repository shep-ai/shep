import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';
import { FleetConfirmDialog } from './fleet-confirm-dialog';

const meta: Meta<typeof FleetConfirmDialog> = {
  title: 'Fleet/FleetConfirmDialog',
  component: FleetConfirmDialog,
  args: {
    open: true,
    onOpenChange: fn(),
    onConfirm: fn(),
    title: 'Retry 3 failed features?',
    description: 'Each retry starts a new agent run for that feature.',
    confirmLabel: 'Retry all',
    pendingLabel: 'Retrying…',
    pending: false,
    testId: 'story-confirm',
  },
};
export default meta;

type Story = StoryObj<typeof FleetConfirmDialog>;

export const Default: Story = {};
export const Pending: Story = { args: { pending: true } };
