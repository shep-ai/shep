/**
 * The console's fleet controller overlay (spec 155): the controller's mode,
 * next-up order and holds, and the core action list — the same actions the
 * CLI and the web drawer offer — performed with Enter. Opened with `m` while
 * the fleetController flag is on. The overlay decides nothing.
 */

import type { TFunction } from 'i18next';
import { matchesKey } from '@mariozechner/pi-tui';
import type { FeatureConsoleActionResult } from '@/application/use-cases/feature-console/feature-console.types.js';
import type {
  FleetControllerView,
  ManageFleetControllerUseCase,
} from '@/application/use-cases/fleet/controller/manage-fleet-controller.use-case.js';
import type { FleetControllerActionItem } from '@/application/use-cases/fleet/controller/fleet-controller-actions.js';
import { ConsoleKey, resolveConsoleKey } from './console-keys.js';
import { fit, paint, sanitizeText, stripStyles } from './console-format.js';
import { NS, SEPARATOR } from './console-labels.js';
import { padTo } from './console-layout.js';
import type { ConsoleOverlay, OverlayPrompt } from './console-overlay.js';

/** Queued features listed above the holds. */
const NEXT_UP_LINES = 5;
const KEY = `${NS}.fleetController`;

export interface FleetControllerDeps {
  loadFleetController: () => Promise<FleetControllerView | undefined>;
  performFleetController: (item: FleetControllerActionItem) => Promise<FeatureConsoleActionResult>;
}

export interface FleetControllerIntents {
  perform(item: FleetControllerActionItem): void;
  close(): void;
  quit(): void;
}

/** The console's controller dependencies, carried out by the manage use case. */
export function fleetControllerDeps(
  manage: Pick<ManageFleetControllerUseCase, 'get' | 'perform'>,
  t: TFunction
): FleetControllerDeps {
  return {
    loadFleetController: async () => {
      const view = await manage.get();
      return view.enabled ? view : undefined;
    },
    performFleetController: async (item) => {
      try {
        const result = await manage.perform(item);
        return result.ok
          ? { ok: true, message: t(`${KEY}.done.${item.action}`) }
          : { ok: false, message: result.message };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

export class FleetControllerOverlay implements ConsoleOverlay {
  private view: FleetControllerView | undefined;
  private index = 0;

  constructor(
    private readonly t: TFunction,
    private readonly intents: FleetControllerIntents
  ) {}

  readonly prompt: OverlayPrompt | undefined = undefined;

  get hint(): string {
    return this.t(`${KEY}.hint`);
  }

  setView(view: FleetControllerView | undefined): void {
    this.view = view;
    this.index = Math.min(this.index, Math.max(0, (view?.actions.length ?? 1) - 1));
  }

  open(): void {
    this.index = 0;
  }

  handleInput(data: string): void {
    if (matchesKey(data, 'ctrl+c')) return this.intents.quit();
    const actions = this.view?.actions ?? [];
    switch (resolveConsoleKey(data)) {
      case ConsoleKey.Up:
        this.index = Math.max(0, this.index - 1);
        return;
      case ConsoleKey.Down:
        this.index = Math.min(Math.max(0, actions.length - 1), this.index + 1);
        return;
      case ConsoleKey.Details:
      case ConsoleKey.Confirm: {
        const item = actions[this.index];
        if (item) this.intents.perform(item);
        return;
      }
      case ConsoleKey.Escape:
      case ConsoleKey.Deny:
        return this.intents.close();
      case ConsoleKey.Quit:
        return this.intents.quit();
      default:
        return;
    }
  }

  render(width: number, height: number): string[] {
    const { t, view } = this;
    const title = paint.title(t(`${KEY}.title`));
    if (!view) {
      return padTo([title, '', paint.muted(`  ${t(`${KEY}.off`)}`)], height).map((l) =>
        fit(l, width)
      );
    }
    const lines = [
      `${title}${paint.muted(`${SEPARATOR}${t(`${KEY}.mode`, { mode: view.policy.mode })}`)}`,
      '',
      paint.heading(t(`${KEY}.nextUp`)),
      ...(view.queue.length === 0
        ? [paint.muted(`  ${t(`${KEY}.emptyQueue`)}`)]
        : view.queue
            .slice(0, NEXT_UP_LINES)
            .map(
              (q) =>
                `  ${q.position}. ${sanitizeText(q.name)}${q.held ? paint.attention(` ${t(`${KEY}.held`)}`) : ''}`
            )),
      paint.heading(t(`${KEY}.holds`)),
      ...(view.activeHolds.length === 0
        ? [paint.muted(`  ${t(`${KEY}.noHolds`)}`)]
        : view.activeHolds.map(
            (h) =>
              `  ${h.agentType ?? h.repositoryPath ?? ''}${paint.muted(`${SEPARATOR}${sanitizeText(h.reason)}`)}`
          )),
      t(`${KEY}.proposals`, { count: view.proposals.length }),
      '',
      paint.heading(t(`${KEY}.actions`)),
      ...view.actions.map((item, i) => {
        const text = fit(
          `  ${t(`${KEY}.action.${item.action}`)}${item.targetId ? ` ${item.targetId.slice(0, 8)}` : ''}`,
          width
        );
        return i === this.index ? paint.selected(stripStyles(text)) : text;
      }),
    ];
    return padTo(lines, height).map((l) => fit(l, width));
  }
}
