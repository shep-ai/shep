/**
 * shep fleet controller (spec 155) — the agent-owned fleet controller.
 *
 *   shep fleet controller [show]
 *   shep fleet controller set [--mode advisory|autonomous] [bound options]
 *   shep fleet controller apply <proposalId>
 *   shep fleet controller lift <holdId>
 *   shep fleet controller clear-plan
 *   shep fleet controller decisions [--limit <n>]
 *
 * Every action goes through ManageFleetControllerUseCase; the web fleet drawer
 * and the TUI console offer the same ones. Rationales are model output and
 * are printed as plain text, never run.
 */

import { Command } from 'commander';
import { container } from '@/infrastructure/di/container.js';
import {
  FleetControllerMode,
  type FleetAdmissionHold,
  type FleetControlDecision,
} from '@/domain/generated/output.js';
import type { FleetControllerBounds } from '@/domain/shared/fleet-control-bounds.js';
import type {
  FleetControllerQueueEntry,
  FleetControllerView,
  ManageFleetControllerUseCase,
} from '@/application/use-cases/fleet/controller/manage-fleet-controller.use-case.js';
import { colors, messages } from '../../ui/index.js';
import { getCliI18n } from '../../i18n.js';
import { examples, fail, runCommand } from '../command-result.js';

const KEY = 'cli:commands.fleetController';
const FAILED = `${KEY}.failed`;
const SHORT_ID_LENGTH = 8;
const MS_PER_MINUTE = 60_000;
const SCORE_DIGITS = 2;

/** `set` options, each naming the bound it sets. */
const BOUND_OPTIONS: readonly [flag: string, key: keyof FleetControllerBounds][] = [
  ['interval', 'minDecisionIntervalMinutes'],
  ['maxShift', 'maxPositionShift'],
  ['maxWait', 'maxQueueWaitMinutes'],
  ['holdMinFailures', 'holdMinFailures'],
  ['holdMinSample', 'holdMinSample'],
  ['holdRate', 'holdFailureRatePercent'],
  ['holdMax', 'holdMaxMinutes'],
  ['retriesPerTick', 'maxRetriesPerTick'],
  ['retriesPerRun', 'maxAutoRetriesPerFeature'],
];

function manage(): ManageFleetControllerUseCase {
  return container.resolve<ManageFleetControllerUseCase>('ManageFleetControllerUseCase');
}

const shortId = (id: string) => id.slice(0, SHORT_ID_LENGTH);
const kebab = (flag: string) => flag.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const minutesFrom = (from: Date | string, to: Date) =>
  Math.max(0, Math.round((to.getTime() - new Date(from).getTime()) / MS_PER_MINUTE));

/** One line for `shep fleet status`; undefined while the controller is off. */
export function formatControllerLine(view: FleetControllerView): string | undefined {
  if (!view.enabled) return undefined;
  const t = getCliI18n().t;
  return t(`${KEY}.statusLine`, {
    mode: view.policy.mode,
    holds: view.activeHolds.length,
    proposals: view.proposals.length,
    plan: view.activePlan
      ? t(`${KEY}.planAge`, { minutes: minutesFrom(view.activePlan.createdAt, new Date()) })
      : t(`${KEY}.noPlan`),
  });
}

function valueText(entry: FleetControllerQueueEntry): string {
  const t = getCliI18n().t;
  const parts = [
    entry.hint.priority ? t(`${KEY}.priority`, { priority: entry.hint.priority }) : undefined,
    entry.hint.opportunityScore !== undefined
      ? t(`${KEY}.score`, { score: entry.hint.opportunityScore.toFixed(SCORE_DIGITS) })
      : undefined,
    entry.held ? colors.warning(t(`${KEY}.held`)) : undefined,
  ].filter(Boolean);
  return parts.length > 0 ? colors.muted(` (${parts.join(', ')})`) : '';
}

function holdText(hold: FleetAdmissionHold): string {
  const t = getCliI18n().t;
  return `  ${shortId(hold.id)}  ${hold.scope} ${hold.agentType ?? hold.repositoryPath ?? ''}  ${t(
    `${KEY}.until`,
    { minutes: minutesFrom(new Date(), new Date(hold.expiresAt)) }
  )}  ${colors.muted(hold.reason)}`;
}

function decisionText(decision: FleetControlDecision): string {
  return `  ${shortId(decision.id)}  ${new Date(decision.createdAt).toISOString()}  ${decision.kind.padEnd(15)}  ${decision.status.padEnd(10)}  ${colors.muted(decision.rationale)}`;
}

function section(title: string, lines: string[], empty: string): void {
  console.log(`  ${colors.brand(title)}`);
  for (const line of lines.length > 0 ? lines : [`  ${colors.muted(empty)}`]) {
    console.log(`  ${line}`);
  }
}

function printView(view: FleetControllerView): void {
  const t = getCliI18n().t;
  const { policy } = view;
  messages.newline();
  console.log(
    `  ${colors.brand(t(`${KEY}.title`))}  ${policy.mode}${view.enabled ? '' : colors.muted(` ${t(`${KEY}.off`)}`)}`
  );
  console.log(`  ${colors.muted(t(`${KEY}.bounds`, policy))}`);
  messages.newline();
  section(
    t(`${KEY}.nextUp`),
    view.queue.map((entry) => `${entry.position}. ${entry.name}${valueText(entry)}`),
    t(`${KEY}.emptyQueue`)
  );
  section(t(`${KEY}.holds`), view.activeHolds.map(holdText), t(`${KEY}.none`));
  section(
    t(`${KEY}.proposals`),
    view.proposals.map(
      (p) =>
        `${decisionText(p)}\n      ${colors.muted(t(`${KEY}.applyHint`, { id: shortId(p.id) }))}`
    ),
    t(`${KEY}.none`)
  );
  section(t(`${KEY}.recent`), view.recentDecisions.map(decisionText), t(`${KEY}.none`));
  messages.newline();
}

function createShowCommand(): Command {
  const t = getCliI18n().t;
  return new Command('show')
    .description(t(`${KEY}.show.description`))
    .addHelpText('after', examples('shep fleet controller', 'shep fleet controller show'))
    .action(() => runCommand(FAILED, async () => printView(await manage().get())));
}

function createSetCommand(): Command {
  const t = getCliI18n().t;
  const set = new Command('set')
    .description(t(`${KEY}.set.description`))
    .option('--mode <mode>', t(`${KEY}.set.modeOption`));
  for (const [flag, key] of BOUND_OPTIONS) {
    set.option(`--${kebab(flag)} <n>`, t(`${KEY}.set.boundOption`, { bound: key }));
  }
  return set
    .addHelpText(
      'after',
      examples(
        'shep fleet controller set --mode autonomous',
        'shep fleet controller set --max-shift 2 --hold-max 30'
      )
    )
    .action((options: Record<string, string | undefined>) =>
      runCommand(FAILED, async () => {
        const modes = Object.values(FleetControllerMode) as string[];
        if (options.mode !== undefined && !modes.includes(options.mode)) {
          return fail(t(`${KEY}.set.badMode`, { values: modes.join(', ') }));
        }
        const bounds: Partial<FleetControllerBounds> = {};
        for (const [flag, key] of BOUND_OPTIONS) {
          if (options[flag] !== undefined) bounds[key] = Number(options[flag]);
        }
        const result = await manage().setPolicy({
          ...(options.mode !== undefined && { mode: options.mode as FleetControllerMode }),
          ...(Object.keys(bounds).length > 0 && { bounds }),
        });
        if (!result.ok) return fail(result.message);
        messages.success(t(`${KEY}.set.saved`, { mode: result.policy.mode }));
      })
    );
}

function createIdCommand(
  name: string,
  act: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>,
  example: string
): Command {
  const t = getCliI18n().t;
  return new Command(name)
    .description(t(`${KEY}.${name}.description`))
    .argument('<id>', t(`${KEY}.idArg`))
    .addHelpText('after', examples(example))
    .action((id: string) =>
      runCommand(FAILED, async () => {
        const result = await act(id);
        if (!result.ok) return fail(result.message);
        messages.success(t(`${KEY}.${name}.done`, { id: shortId(id) }));
      })
    );
}

function createClearPlanCommand(): Command {
  const t = getCliI18n().t;
  return new Command('clear-plan')
    .description(t(`${KEY}.clearPlan.description`))
    .addHelpText('after', examples('shep fleet controller clear-plan'))
    .action(() =>
      runCommand(FAILED, async () => {
        const result = await manage().clearPlan();
        if (!result.ok) return fail(result.message);
        messages.success(t(`${KEY}.clearPlan.done`));
      })
    );
}

function createDecisionsCommand(): Command {
  const t = getCliI18n().t;
  return new Command('decisions')
    .description(t(`${KEY}.decisions.description`))
    .option('--limit <n>', t(`${KEY}.decisions.limitOption`))
    .addHelpText('after', examples('shep fleet controller decisions --limit 50'))
    .action((options: { limit?: string }) =>
      runCommand(FAILED, async () => {
        const limit = options.limit === undefined ? undefined : Number(options.limit);
        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
          return fail(t(`${KEY}.decisions.badLimit`));
        }
        const decisions = await manage().listDecisions(limit);
        if (decisions.length === 0) messages.info(t(`${KEY}.none`));
        for (const decision of decisions) console.log(decisionText(decision));
      })
    );
}

export function createControllerCommand(): Command {
  const t = getCliI18n().t;
  const controller = new Command('controller').description(t(`${KEY}.description`));
  controller.addCommand(createShowCommand(), { isDefault: true });
  controller.addCommand(createSetCommand());
  controller.addCommand(
    createIdCommand(
      'apply',
      (id) => manage().applyProposal(id),
      'shep fleet controller apply 3f2a9c1e'
    )
  );
  controller.addCommand(
    createIdCommand('lift', (id) => manage().liftHold(id), 'shep fleet controller lift 3f2a9c1e')
  );
  controller.addCommand(createClearPlanCommand());
  controller.addCommand(createDecisionsCommand());
  return controller;
}
