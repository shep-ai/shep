import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';
import { FleetControllerBadge } from './fleet-controller-badge';
import { ADVISORY_WITH_PROPOSALS, AUTONOMOUS_WITH_HOLDS } from './fleet-controller-fixtures';

const meta: Meta<typeof FleetControllerBadge> = {
  title: 'Fleet/FleetControllerBadge',
  component: FleetControllerBadge,
  args: { onClick: fn() },
};
export default meta;

type Story = StoryObj<typeof FleetControllerBadge>;

export const Advisory: Story = { args: { snapshot: ADVISORY_WITH_PROPOSALS } };
export const AutonomousWithHolds: Story = { args: { snapshot: AUTONOMOUS_WITH_HOLDS } };
export const FlagOff: Story = { args: { snapshot: undefined } };
