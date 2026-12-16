import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import {
  InvestigationStatus,
  OpportunityStatus,
  Priority,
  type Opportunity,
  type WorkItem,
  type WorkItemInvestigation,
} from '@/domain/generated/output.js';
import { ResolveFeatureValueHintsUseCase } from '@/application/use-cases/fleet/controller/resolve-feature-value-hints.use-case.js';
import { InMemoryInvestigations } from '../../../../../helpers/investigation-repository.mock.js';
import { InMemoryOpportunities } from '../../../../../helpers/opportunity-repositories.mock.js';
import type { GetOpportunityBoardUseCase } from '@/application/use-cases/opportunities/get-opportunity-board.use-case.js';
import type { IWorkItemRepository } from '@/application/ports/output/repositories/work-item-repository.interface.js';

const T = new Date('2026-12-16T10:00:00Z');

function investigation(id: string, workItemId: string, featureId: string): WorkItemInvestigation {
  return {
    id,
    workItemId,
    featureId,
    repositoryPath: '/repo',
    status: InvestigationStatus.Completed,
    hypotheses: [],
    createdAt: T,
    updatedAt: T,
  };
}

function opportunity(id: string, workItemId: string): Opportunity {
  return {
    id,
    spaceId: 'space-1',
    title: `Opportunity ${id}`,
    problem: '',
    status: OpportunityStatus.Building,
    reviewHours: 2,
    confidence: 0.8,
    strategic: false,
    workItemId,
    createdAt: T,
    updatedAt: T,
  } as Opportunity;
}

function setup() {
  const investigations = new InMemoryInvestigations();
  const opportunities = new InMemoryOpportunities();
  const workItems = {
    findById: vi.fn(async (id: string) =>
      id === 'wi-1' ? ({ id, priority: Priority.Urgent } as WorkItem) : null
    ),
  } as unknown as IWorkItemRepository;
  const board = {
    execute: vi.fn(async () => ({
      ok: true,
      board: { ranked: [{ opportunity: { id: 'opp-1' }, score: 12.5 }] },
    })),
  } as unknown as GetOpportunityBoardUseCase;
  const useCase = new ResolveFeatureValueHintsUseCase(
    investigations,
    workItems,
    opportunities,
    board
  );
  return { investigations, opportunities, workItems, board, useCase };
}

describe('ResolveFeatureValueHintsUseCase', () => {
  it('gives a linked feature its work item priority and calibrated opportunity score', async () => {
    const { investigations, opportunities, useCase, board } = setup();
    await investigations.create(investigation('inv-1', 'wi-1', 'f-1'));
    await opportunities.create(opportunity('opp-1', 'wi-1'));

    const hints = await useCase.execute(['f-1']);

    expect(hints.get('f-1')).toEqual({
      priority: Priority.Urgent,
      opportunityScore: 12.5,
      opportunityTitle: 'Opportunity opp-1',
    });
    expect(board.execute).toHaveBeenCalledWith('space-1');
  });

  it('gives a feature with a work item but no opportunity only its priority', async () => {
    const { investigations, useCase } = setup();
    await investigations.create(investigation('inv-1', 'wi-1', 'f-1'));
    expect((await useCase.execute(['f-1'])).get('f-1')).toEqual({ priority: Priority.Urgent });
  });

  it('leaves an unlinked feature unscored', async () => {
    const { useCase } = setup();
    expect((await useCase.execute(['f-x'])).get('f-x')).toEqual({});
  });

  it('reads each space board once however many features share it', async () => {
    const { investigations, opportunities, useCase, board } = setup();
    await investigations.create(investigation('inv-1', 'wi-1', 'f-1'));
    await investigations.create(investigation('inv-2', 'wi-1', 'f-2'));
    await opportunities.create(opportunity('opp-1', 'wi-1'));
    await useCase.execute(['f-1', 'f-2']);
    expect(board.execute).toHaveBeenCalledTimes(1);
  });

  it('treats a failing lookup as unscored rather than throwing', async () => {
    const { investigations, useCase } = setup();
    vi.spyOn(investigations, 'findByFeatureId').mockRejectedValue(new Error('db gone'));
    expect((await useCase.execute(['f-1'])).get('f-1')).toEqual({});
  });
});
