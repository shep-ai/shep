import type { Meta, StoryObj } from '@storybook/react';
import { FactoryStatusCards } from './factory-status-cards';
import { STATUS } from './factory-fixtures';
import { SUMMARY } from '../audits/audit-fixtures';

const meta: Meta<typeof FactoryStatusCards> = {
  title: 'Features/Factory/FactoryStatusCards',
  component: FactoryStatusCards,
  parameters: { layout: 'padded' },
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<typeof meta>;

/** An incident, an action and two customers wait on people. */
export const Default: Story = { args: { status: STATUS } };

export const Quiet: Story = {
  args: {
    status: { ...STATUS, openIncidents: 0, actionsAwaitingApproval: 0, customersToTell: 0 },
  },
};

/** The approval audit flag is on and one disagreement holds a merge (spec 154). */
export const WithAuditDisagreements: Story = {
  args: { status: { ...STATUS, approvalAudit: SUMMARY } },
};
