/**
 * shep fleet audits (spec 154) — the independent audit of approvals made
 * without a person.
 *
 *   shep fleet audits list [--disagreements] [--feature <id>] [--mechanism <m>]
 *   shep fleet audits show <id>
 *   shep fleet audits ack|dismiss|apply|revert <id>
 *   shep fleet audits run [<id>]
 *
 * Every action goes through a use case; the web /audits page offers the same
 * ones. Findings are auditor output and are printed as plain text, never run.
 */

import { Command } from 'commander';
import { container } from '@/infrastructure/di/container.js';
import {
  ApprovalAuditAction,
  ApprovalAuditVerdict,
  AutomaticApprovalMechanism,
} from '@/domain/generated/output.js';
import type {
  ApprovalAuditView,
  ListApprovalAuditsInput,
  ListApprovalAuditsUseCase,
} from '@/application/use-cases/approval-audit/list-approval-audits.use-case.js';
import type { ResolveApprovalAuditUseCase } from '@/application/use-cases/approval-audit/resolve-approval-audit.use-case.js';
import type { RunApprovalAuditUseCase } from '@/application/use-cases/approval-audit/run-approval-audit.use-case.js';
import type {
  ApprovalAuditSummary,
  GetApprovalAuditSummaryUseCase,
} from '@/application/use-cases/approval-audit/get-approval-audit-summary.use-case.js';
import { colors, messages, renderDetailView } from '../../ui/index.js';
import { getCliI18n } from '../../i18n.js';
import { examples, fail, runCommand } from '../command-result.js';

const AUDITS = 'cli:commands.audits';
const FAILED = `${AUDITS}.failed`;
const CLI_ACTOR = 'user:cli';
const SHORT_ID_LENGTH = 8;
const PERCENT = 100;

function shortId(id: string): string {
  return id.slice(0, SHORT_ID_LENGTH);
}

function percent(rate: number): string {
  return `${Math.round(rate * PERCENT)}%`;
}

/** One line for `shep fleet status` / `shep factory status`; undefined with the flag off. */
export function formatAuditSummary(summary: ApprovalAuditSummary | undefined): string | undefined {
  if (!summary) return undefined;
  const t = getCliI18n().t;
  if (summary.disagreementRate === undefined) {
    return t(`${AUDITS}.summaryNone`, { days: summary.windowDays });
  }
  return t(`${AUDITS}.summaryValue`, {
    disagreed: summary.disagreed,
    audited: summary.audited,
    rate: percent(summary.disagreementRate),
    days: summary.windowDays,
    held: summary.openHolds,
  });
}

function verdictText(view: ApprovalAuditView): string {
  const { audit } = view;
  if (audit.verdict === ApprovalAuditVerdict.Disagree) return colors.warning(audit.verdict);
  return audit.verdict ?? colors.muted(audit.status);
}

function printList(views: readonly ApprovalAuditView[]): void {
  const t = getCliI18n().t;
  if (views.length === 0) {
    messages.info(t(`${AUDITS}.none`));
    return;
  }
  for (const view of views) {
    const { audit } = view;
    console.log(
      `  ${shortId(audit.id)}  ${audit.gate.padEnd(5)}  ${audit.mechanism.padEnd(22)}  ` +
        `${verdictText(view)}  ${colors.muted(audit.resolution)}  ${view.featureName ?? audit.featureId}`
    );
    if (view.proposal) console.log(`    ${colors.muted(t(`${AUDITS}.proposes`))} ${view.proposal}`);
  }
}

function printShow(view: ApprovalAuditView): void {
  const t = getCliI18n().t;
  const { audit } = view;
  const field = (key: string, value: string | undefined) => ({
    label: t(`${AUDITS}.fields.${key}`),
    value,
  });
  renderDetailView({
    title: t(`${AUDITS}.showTitle`, { id: shortId(audit.id) }),
    sections: [
      {
        fields: [
          field('feature', view.featureName ?? audit.featureId),
          field('gate', audit.gate),
          field('mechanism', audit.mechanism),
          field('approved', audit.approvedAt.toISOString()),
          field('status', audit.status),
          field('verdict', audit.verdict),
          field('severity', audit.severity),
          field('independence', audit.independence),
          field('evidence', audit.evidenceSource),
          field('proposal', view.proposal),
          field('resolution', audit.resolution),
          field('holdsMerge', audit.holdsMerge ? t(`${AUDITS}.yes`) : undefined),
        ],
      },
    ],
    ...(audit.findings && audit.findings.length > 0
      ? {
          textBlocks: [
            { title: t(`${AUDITS}.fields.findings`), content: audit.findings.join('\n') },
          ],
        }
      : {}),
  });
}

function createListCommand(): Command {
  const t = getCliI18n().t;
  return new Command('list')
    .description(t(`${AUDITS}.list.description`))
    .option('--disagreements', t(`${AUDITS}.list.disagreementsOption`))
    .option('--feature <id>', t(`${AUDITS}.list.featureOption`))
    .option('--mechanism <mechanism>', t(`${AUDITS}.list.mechanismOption`))
    .addHelpText(
      'after',
      examples('shep fleet audits list', 'shep fleet audits list --disagreements')
    )
    .action((options: { disagreements?: boolean; feature?: string; mechanism?: string }) =>
      runCommand(FAILED, async () => {
        const mechanisms = Object.values(AutomaticApprovalMechanism) as string[];
        if (options.mechanism && !mechanisms.includes(options.mechanism)) {
          return fail(t(`${AUDITS}.list.badMechanism`, { values: mechanisms.join(', ') }));
        }
        const input: ListApprovalAuditsInput = {
          ...(options.disagreements && { verdict: ApprovalAuditVerdict.Disagree }),
          ...(options.feature && { featureId: options.feature }),
          ...(options.mechanism && { mechanism: options.mechanism as AutomaticApprovalMechanism }),
        };
        const views = await container
          .resolve<ListApprovalAuditsUseCase>('ListApprovalAuditsUseCase')
          .execute(input);
        const summary = await container
          .resolve<GetApprovalAuditSummaryUseCase>('GetApprovalAuditSummaryUseCase')
          .execute();
        messages.newline();
        const line = formatAuditSummary(summary);
        if (line) console.log(`  ${line}`);
        messages.newline();
        printList(views ?? []);
      })
    );
}

function createShowCommand(): Command {
  const t = getCliI18n().t;
  return new Command('show')
    .description(t(`${AUDITS}.show.description`))
    .argument('<id>', t(`${AUDITS}.idArg`))
    .addHelpText('after', examples('shep fleet audits show 3f2a9c1e'))
    .action((id: string) =>
      runCommand(FAILED, async () => {
        const view = await container
          .resolve<ListApprovalAuditsUseCase>('ListApprovalAuditsUseCase')
          .get(id);
        if (!view) return fail(t(`${AUDITS}.notFound`, { id }));
        printShow(view);
      })
    );
}

const ACTION_VERBS: readonly [string, ApprovalAuditAction][] = [
  ['ack', ApprovalAuditAction.Acknowledge],
  ['dismiss', ApprovalAuditAction.Dismiss],
  ['apply', ApprovalAuditAction.Apply],
  ['revert', ApprovalAuditAction.Revert],
];

function createActionCommand(verb: string, action: ApprovalAuditAction): Command {
  const t = getCliI18n().t;
  return new Command(verb)
    .description(t(`${AUDITS}.${verb}.description`))
    .argument('<id>', t(`${AUDITS}.idArg`))
    .addHelpText('after', examples(`shep fleet audits ${verb} 3f2a9c1e`))
    .action((id: string) =>
      runCommand(FAILED, async () => {
        const result = await container
          .resolve<ResolveApprovalAuditUseCase>('ResolveApprovalAuditUseCase')
          .execute({ auditId: id, action, actor: CLI_ACTOR });
        if (!result.ok) return fail(result.reason);
        messages.success(
          t(`${AUDITS}.resolved`, {
            id: shortId(result.audit.id),
            resolution: result.audit.resolution,
          })
        );
      })
    );
}

function createRunCommand(): Command {
  const t = getCliI18n().t;
  return new Command('run')
    .description(t(`${AUDITS}.run.description`))
    .argument('[id]', t(`${AUDITS}.idArg`))
    .addHelpText('after', examples('shep fleet audits run', 'shep fleet audits run 3f2a9c1e'))
    .action((id: string | undefined) =>
      runCommand(FAILED, async () => {
        const runner = container.resolve<RunApprovalAuditUseCase>('RunApprovalAuditUseCase');
        if (id) {
          const audit = await runner.auditOne(id);
          if (!audit) return fail(t(`${AUDITS}.run.cannotRun`, { id }));
          messages.success(
            t(`${AUDITS}.run.ranOne`, {
              id: shortId(audit.id),
              verdict: audit.verdict ?? audit.status,
            })
          );
          return;
        }
        const result = await runner.runDue();
        messages.success(
          t(`${AUDITS}.run.ranDue`, { audited: result.audited, skipped: result.skipped })
        );
      })
    );
}

export function createAuditsCommand(): Command {
  const t = getCliI18n().t;
  const audits = new Command('audits').description(t(`${AUDITS}.description`));
  audits.addCommand(createListCommand(), { isDefault: true });
  audits.addCommand(createShowCommand());
  for (const [verb, action] of ACTION_VERBS) audits.addCommand(createActionCommand(verb, action));
  audits.addCommand(createRunCommand());
  return audits;
}
