/**
 * shep fleet status
 *
 * Displays aggregate health and status counts across the fleet:
 * cruising, queued, attention needed, and the circuit breaker condition.
 */

import { Command } from 'commander';
import { container } from '@/infrastructure/di/container.js';
import { GetFleetOverviewUseCase } from '@/application/use-cases/fleet/get-fleet-overview.use-case.js';
import type { FleetBreakerTrip } from '@/domain/generated/output.js';
import { colors, fmt, messages, symbols } from '../../ui/index.js';
import { formatAgo } from '../../ui/relative-time.js';
import { formatAuditSummary } from './audits.command.js';
import { formatControllerLine } from './controller.command.js';
import type { ManageFleetControllerUseCase } from '@/application/use-cases/fleet/controller/manage-fleet-controller.use-case.js';
import type { GetApprovalAuditSummaryUseCase } from '@/application/use-cases/approval-audit/get-approval-audit-summary.use-case.js';

/** Renders a count, dimmed when it is zero. */
function renderCount(value: number, format: (text: string) => string): string {
  return value > 0 ? format(String(value)) : colors.muted('0');
}

/**
 * The recorded breaker trip (spec 152): when it tripped and why. Empty when no
 * trip is open — the live TRIPPED/Normal line still reports the judgement.
 */
export function formatBreakerTripLines(
  trip: FleetBreakerTrip | undefined,
  now: Date = new Date()
): string[] {
  if (!trip) return [];
  return [
    `  ${colors.error(symbols.error)} ${fmt.bold('Breaker Trip:')} ${colors.error(`Tripped ${formatAgo(trip.trippedAt, { now })}`)}`,
    `    ${colors.muted(trip.reason)}`,
    `    ${colors.muted('Run `shep fleet resume` once you have looked — it releases the queue and acknowledges the trip.')}`,
  ];
}

export function createStatusCommand(): Command {
  return new Command('status')
    .description('Display aggregate health and status across the agent fleet')
    .option('--repo <path>', 'Filter fleet to a specific repository path')
    .addHelpText(
      'after',
      `
Examples:
  $ shep fleet status
  $ shep fleet status --repo ~/src/shop`
    )
    .action(async (options: { repo?: string }) => {
      try {
        const useCase = container.resolve(GetFleetOverviewUseCase);
        const overview = await useCase.execute(options.repo);

        const { total, cruising, queued, attentionNeeded, failed } = overview.counts;

        messages.newline();
        console.log(`  ${colors.brand('=== Shep Fleet Health ===')}`);
        console.log(`  Total Features:     ${fmt.bold(String(total))}`);
        console.log(
          `  ${colors.success(symbols.success)} Cruising:          ${renderCount(cruising, colors.success)}`
        );
        console.log(
          `  ${colors.info(symbols.bullet)} Queued:            ${renderCount(queued, colors.info)}`
        );
        console.log(
          `  ${attentionNeeded > 0 ? colors.warning(symbols.warning) : colors.muted(symbols.dotEmpty)} Attention Needed:  ${renderCount(attentionNeeded, colors.warning)}`
        );
        console.log(
          `  ${failed > 0 ? colors.error(symbols.error) : colors.muted(symbols.dotEmpty)} Failed:            ${renderCount(failed, colors.error)}`
        );

        messages.newline();
        if (overview.queuePaused) {
          console.log(
            `  ${colors.warning(symbols.warning)} ${fmt.bold('Admission Queue:')} ${colors.warning('PAUSED')}`
          );
          console.log(`    ${colors.muted(overview.queuePaused.reason)}`);
          console.log(
            `    ${colors.muted('New work is parked; running agents continue. Run `shep fleet resume` to admit again.')}`
          );
          messages.newline();
        }

        const tripLines = formatBreakerTripLines(overview.breakerTrip);
        if (tripLines.length > 0) {
          for (const line of tripLines) console.log(line);
          messages.newline();
        }

        if (overview.circuitBreakerTripped) {
          console.log(
            `  ${colors.error(symbols.error)} ${fmt.bold('Circuit Breaker:')} ${colors.error('TRIPPED')}`
          );
          console.log(
            `    ${colors.muted(overview.circuitBreakerReason ?? 'Failure thresholds exceeded')}`
          );
          console.log(
            `    ${colors.muted('Recent agent runs are failing repeatedly — run `shep fleet triage` to inspect them.')}`
          );
        } else {
          console.log(
            `  ${colors.success(symbols.success)} ${fmt.bold('Circuit Breaker:')} ${colors.success('Normal')}`
          );
        }

        // Independent approval audit (spec 154); absent with its flag off.
        const auditLine = formatAuditSummary(
          await container
            .resolve<GetApprovalAuditSummaryUseCase>('GetApprovalAuditSummaryUseCase')
            .execute()
        );
        if (auditLine) console.log(`  ${auditLine}`);

        // Autonomous fleet controller (spec 155); absent with its flag off.
        const controllerLine = formatControllerLine(
          await container
            .resolve<ManageFleetControllerUseCase>('ManageFleetControllerUseCase')
            .get()
        );
        if (controllerLine) console.log(`  ${controllerLine}`);
        messages.newline();
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        messages.error('Failed to retrieve fleet status', err);
        process.exitCode = 1;
      }
    });
}
