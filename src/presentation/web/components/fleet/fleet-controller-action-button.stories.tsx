import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';
import { FleetControllerAction } from '@shepai/core/domain/generated/output';
import { FleetControllerActionButton } from './fleet-controller-action-button';

const meta: Meta<typeof FleetControllerActionButton> = {
  title: 'Fleet/FleetControllerActionButton',
  component: FleetControllerActionButton,
  args: {
    onAction: fn(),
    pending: false,
    item: { action: FleetControllerAction.LiftHold, targetId: 'hold-1' },
  },
};
export default meta;

type Story = StoryObj<typeof FleetControllerActionButton>;

export const Default: Story = {};
export const Pending: Story = { args: { pending: true } };
export const SwitchMode: Story = {
  args: { item: { action: FleetControllerAction.SwitchToAutonomous } },
};
