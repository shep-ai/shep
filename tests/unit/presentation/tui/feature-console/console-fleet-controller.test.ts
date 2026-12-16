/**
 * The console's fleet controller overlay (spec 155): the controller's mode,
 * next-up order and holds, and exactly the core action list, performed with
 * Enter. The overlay decides nothing; performing is an intent.
 */

import { describe, it, expect, vi, beforeAll } from 'vitest';
import type { TFunction } from 'i18next';
import { initI18n } from '@/presentation/tui/i18n.js';
import {
  FleetControllerOverlay,
  fleetControllerDeps,
} from '@/presentation/tui/feature-console/console-fleet-controller.js';
import { ConsoleKey, resolveConsoleKey } from '@/presentation/tui/feature-console/console-keys.js';
import {
  AgentType,
  FleetControllerAction,
  FleetControllerMode,
  FleetHoldScope,
} from '@/domain/generated/output.js';
import { resolveFleetControllerPolicy } from '@/domain/shared/fleet-control-bounds.js';
import type { FleetControllerView } from '@/application/use-cases/fleet/controller/manage-fleet-controller.use-case.js';

const ESC = '\x1b';
const KEY = { down: `${ESC}[B`, enter: '\r', escape: ESC, ctrlC: '\x03' } as const;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b_[^\x07]*\x07/g;
const plain = (lines: string[]) => lines.map((l) => l.replace(ANSI, '')).join('\n');
const T = new Date('2026-12-16T12:00:00Z');

const VIEW: FleetControllerView = {
  enabled: true,
  policy: { ...resolveFleetControllerPolicy(null), mode: FleetControllerMode.Autonomous },
  activeHolds: [
    {
      id: 'hold-1',
      scope: FleetHoldScope.AgentType,
      agentType: AgentType.CodexCli,
      reason: 'codex keeps failing',
      decisionId: 'd',
      expiresAt: T,
      createdAt: T,
      updatedAt: T,
    },
  ],
  proposals: [],
  recentDecisions: [],
  queue: [{ featureId: 'f1', name: 'Fix login', position: 1, held: false, hint: {} }],
  actions: [
    { action: FleetControllerAction.SwitchToAdvisory },
    { action: FleetControllerAction.LiftHold, targetId: 'hold-1' },
  ],
};

let t: TFunction;
beforeAll(async () => {
  t = (await initI18n('en')).t;
});

function overlay() {
  const intents = { perform: vi.fn(), close: vi.fn(), quit: vi.fn() };
  const view = new FleetControllerOverlay(t, intents);
  view.setView(VIEW);
  view.open();
  return { view, intents };
}

describe('FleetControllerOverlay', () => {
  it('opens on m', () => {
    expect(resolveConsoleKey('m')).toBe(ConsoleKey.FleetController);
  });

  it('shows the mode, next-up order, holds and the offered actions', () => {
    const out = plain(overlay().view.render(80, 20));
    expect(out).toContain('Fleet controller');
    expect(out).toContain('autonomous');
    expect(out).toContain('1. Fix login');
    expect(out).toContain('codex-cli');
    expect(out).toContain('Switch to Advisory');
    expect(out).toContain('Lift hold');
  });

  it('performs the selected action with Enter', () => {
    const { view, intents } = overlay();
    view.handleInput(KEY.down);
    view.handleInput(KEY.enter);
    expect(intents.perform).toHaveBeenCalledWith({
      action: FleetControllerAction.LiftHold,
      targetId: 'hold-1',
    });
  });

  it('closes on Escape and quits on Ctrl+C', () => {
    const { view, intents } = overlay();
    view.handleInput(KEY.escape);
    view.handleInput(KEY.ctrlC);
    expect(intents.close).toHaveBeenCalled();
    expect(intents.quit).toHaveBeenCalled();
  });

  it('says so when the controller is off', () => {
    const { view } = overlay();
    view.setView(undefined);
    expect(plain(view.render(80, 10))).toContain('off');
  });
});

describe('fleetControllerDeps', () => {
  it('loads the view and performs through the use case, reporting the outcome', async () => {
    const manage = {
      get: vi.fn(async () => VIEW),
      perform: vi
        .fn()
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce({ ok: false, message: 'No active hold "x".' }),
    };
    const deps = fleetControllerDeps(manage, t);
    expect(await deps.loadFleetController()).toBe(VIEW);
    expect((await deps.performFleetController(VIEW.actions[1])).ok).toBe(true);
    expect(await deps.performFleetController(VIEW.actions[1])).toEqual({
      ok: false,
      message: 'No active hold "x".',
    });
  });

  it('hides the view while the controller is off', async () => {
    const deps = fleetControllerDeps(
      { get: vi.fn(async () => ({ ...VIEW, enabled: false })), perform: vi.fn() },
      t
    );
    expect(await deps.loadFleetController()).toBeUndefined();
  });
});
