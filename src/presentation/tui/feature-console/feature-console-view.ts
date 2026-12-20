/**
 * Feature console view (specs 142, 143, 145, 146, 147, 150).
 *
 * A pi-tui Component that draws one full screen: header, needs-you strip,
 * roster, a details or log pane, a status line and a key bar — or an overlay
 * (chat, learned-harness decisions, the create form) in place of the body.
 * It holds only UI state (mode, pane, prompts, the open overlay); the roster
 * holds selection and the filter. Everything about the features comes from the snapshot, and every key that
 * changes something becomes an intent the app carries out through a use case.
 */

import { matchesKey, type Component } from '@mariozechner/pi-tui';
import { FeatureConsoleAction, FeaturePaneContent } from '@/domain/generated/output.js';
import type {
  FeatureConsoleActionResult,
  FeatureConsoleRow,
  FeatureConsoleSnapshot,
  FeatureLogTail,
} from '@/application/use-cases/feature-console/feature-console.types.js';
import {
  ConsoleKey,
  DIRECT_ACTIONS,
  NAVIGATION,
  PANE_KEYS,
  resolveConsoleKey,
} from './console-keys.js';
import type { FeatureConsoleViewDeps } from './console-intents.js';
import type { ConsoleOverlay } from './console-overlay.js';
import { createOverlays, type ConsoleOverlays } from './console-overlays.js';
import { CommandPalette, paletteEntries } from './console-palette.js';
import { ConsolePrompts } from './console-prompts.js';
import { ConsoleRoster } from './console-roster.js';
import { ConsoleMode, ConsolePane, chromeHeight, renderConsoleFrame } from './console-screen.js';

export type { FeatureConsoleIntents, FeatureConsoleViewDeps } from './console-intents.js';

export class FeatureConsoleView implements Component {
  private snapshot: FeatureConsoleSnapshot | undefined;
  private readonly roster = new ConsoleRoster();
  private mode = ConsoleMode.Browse;
  private pane = ConsolePane.Details;
  private log: FeatureLogTail | undefined;
  private busy: string | undefined;
  private status: FeatureConsoleActionResult | undefined;
  private refreshError: string | undefined;
  private readonly prompts = new ConsolePrompts({
    submitReject: (feedback) => this.act(FeatureConsoleAction.Reject, feedback),
    filterChanged: () => this.applyFilter(),
    closed: () => {
      this.mode = ConsoleMode.Browse;
      this.deps.intents.requestRender();
    },
  });
  private readonly palette = new CommandPalette();
  /** The chat, harness decisions and create form; the app feeds them what they show. */
  readonly overlays: ConsoleOverlays;
  /** Set only in {@link ConsoleMode.Overlay}. */
  private overlay: ConsoleOverlay | undefined;
  /** The feature the chat is attached to. */
  private chatRow: FeatureConsoleRow | undefined;

  constructor(private readonly deps: FeatureConsoleViewDeps) {
    this.overlays = createOverlays(deps, {
      chatRow: () => this.chatRow,
      busy: () => this.busy !== undefined,
      closed: () => {
        this.overlay = undefined;
        this.mode = ConsoleMode.Browse;
        deps.intents.requestRender();
      },
    });
  }

  // ── state from the app ─────────────────────────────────────────────────────

  setSnapshot(snapshot: FeatureConsoleSnapshot): void {
    this.snapshot = snapshot;
    this.roster.setRows(snapshot.rows);
    this.refreshError = undefined;
  }

  setRefreshError(message: string | undefined): void {
    this.refreshError = message;
  }

  setLog(tail: FeatureLogTail): void {
    this.log = tail;
  }

  /** Text shown while an action runs; undefined when it finished. */
  setBusy(text: string | undefined): void {
    this.busy = text;
  }

  setStatus(result: FeatureConsoleActionResult | undefined): void {
    this.status = result;
  }

  get selectedRow(): FeatureConsoleRow | undefined {
    return this.roster.selected;
  }

  // ── input ──────────────────────────────────────────────────────────────────

  handleInput(data: string): void {
    const key = resolveConsoleKey(data);
    if (this.mode === ConsoleMode.Palette) return this.handlePaletteInput(data, key);
    if (this.overlay) return this.overlay.handleInput(data);
    // In a prompt letters are text; only ctrl+c still means quit.
    const ctrlC = key === ConsoleKey.Quit && matchesKey(data, 'ctrl+c');
    if (!ctrlC && this.prompts.handle(this.mode, data)) return;
    if (key === undefined) return;

    if (this.mode === ConsoleMode.Browse) return this.handleBrowseKey(key);
    // A confirmation or help: any key closes it; y confirms, q quits.
    if (key === ConsoleKey.Confirm && this.mode === ConsoleMode.ConfirmStop) {
      this.act(FeatureConsoleAction.Stop);
    }
    if (key === ConsoleKey.Confirm && this.mode === ConsoleMode.ConfirmReleaseQueue) {
      this.deps.intents.releaseQueue();
    }
    if (key === ConsoleKey.Quit) this.deps.intents.quit();
    this.mode = ConsoleMode.Browse;
  }

  private handlePaletteInput(data: string, key: ConsoleKey | undefined): void {
    if (key === ConsoleKey.Quit && matchesKey(data, 'ctrl+c')) return this.deps.intents.quit();
    const result = this.palette.handleInput(data);
    if (!result.close && !result.run) return;
    this.palette.close();
    this.mode = ConsoleMode.Browse;
    // The palette replays the key: one path per command, with the key's own guards.
    if (result.run) this.handleBrowseKey(result.run);
  }

  private handleBrowseKey(key: ConsoleKey): void {
    const move = NAVIGATION[key];
    if (move) return this.moveSelection(move(this.rosterCapacity(), this.roster.rows.length));
    switch (key) {
      case ConsoleKey.Palette:
        this.palette.open(
          paletteEntries(
            {
              row: this.selectedRow,
              filterActive: this.roster.query.trim() !== '',
              harnessDecisions: this.harnessCount,
              newFeature: this.deps.newFeature === true,
              fleetController: this.deps.fleetController === true,
            },
            this.deps.t
          )
        );
        this.mode = ConsoleMode.Palette;
        return;
      case ConsoleKey.ClearFilter:
        return this.prompts.clearFilter();
      case ConsoleKey.Details:
        this.pane = ConsolePane.Details;
        this.deps.intents.showLog(undefined);
        return;
      case ConsoleKey.Log:
        this.pane = ConsolePane.Log;
        this.log = undefined;
        this.deps.intents.showLog(this.selectedRow);
        return;
      case ConsoleKey.Filter:
        this.mode = ConsoleMode.Filter;
        return this.prompts.openFilter();
      case ConsoleKey.Help:
        this.mode = ConsoleMode.Help;
        return;
      case ConsoleKey.Quit:
      case ConsoleKey.Escape:
        this.deps.intents.quit();
        return;
      case ConsoleKey.Reject:
        if (!this.offers(FeatureConsoleAction.Reject)) return;
        this.mode = ConsoleMode.Reject;
        return this.prompts.openReject();
      case ConsoleKey.Stop:
        if (this.offers(FeatureConsoleAction.Stop)) this.mode = ConsoleMode.ConfirmStop;
        return;
      case ConsoleKey.ReleaseQueue:
        // Offered only while a pause is in force or a recorded trip is open
        // (spec 152): the console cannot park the queue, and a release with
        // nothing to release should not fire on a stray key press.
        if (this.queuePaused || this.breakerTripOpen) this.mode = ConsoleMode.ConfirmReleaseQueue;
        return;
      default:
        return this.runKey(key);
    }
  }

  private runKey(key: ConsoleKey): void {
    const action = DIRECT_ACTIONS[key];
    if (action) return this.act(action);
    const row = this.selectedRow;
    if (key === ConsoleKey.CopyId && row) return this.deps.intents.copyId(row);
    if (key === ConsoleKey.ControlCenter) return this.deps.intents.openControlCenter();
    if (key === ConsoleKey.Chat && row) return this.openChat(row);
    const { harness, create, controller } = this.overlays;
    if (key === ConsoleKey.HarnessDecisions && this.deps.harnessDecisions) {
      return this.openOverlay(harness, () => harness.open());
    }
    if (key === ConsoleKey.FleetController && this.deps.fleetController) {
      return this.openOverlay(controller, () => controller.open());
    }
    if (key === ConsoleKey.NewFeature && row && this.deps.newFeature) {
      return this.openOverlay(create, () =>
        create.open({ name: row.repositoryName, path: row.repositoryPath })
      );
    }
    const pane = PANE_KEYS[key];
    if (!pane || !row) return;
    const [content, placement] = pane;
    if (content === FeaturePaneContent.Log && !row.runId) return;
    this.deps.intents.openPane(row, content, placement);
  }

  private openChat(row: FeatureConsoleRow): void {
    this.chatRow = row;
    this.openOverlay(this.overlays.chat, () => this.overlays.chat.open(row.name));
    this.deps.intents.openChat(row);
  }

  private openOverlay(overlay: ConsoleOverlay, open: () => void): void {
    open();
    this.status = undefined;
    this.overlay = overlay;
    this.mode = ConsoleMode.Overlay;
  }

  private get harnessCount(): number {
    return this.deps.harnessDecisions ? this.overlays.harness.count : 0;
  }

  private moveSelection(delta: number): void {
    if (this.roster.move(delta)) this.selectionChanged();
  }

  private applyFilter(): void {
    const before = this.selectedRow?.featureId;
    this.roster.setQuery(this.prompts.query);
    if (this.selectedRow?.featureId !== before) this.selectionChanged();
  }

  private selectionChanged(): void {
    // The last action's result belongs to the feature it was run on.
    this.status = undefined;
    if (this.pane === ConsolePane.Log) {
      this.log = undefined;
      this.deps.intents.showLog(this.selectedRow);
    }
  }

  private get queuePaused(): boolean {
    return this.snapshot?.fleet.queuePause !== undefined;
  }

  /** The overview reports a trip only while it is open, so presence is enough. */
  private get breakerTripOpen(): boolean {
    return this.snapshot?.fleet.breakerTrip !== undefined;
  }

  private offers(action: FeatureConsoleAction): boolean {
    return !this.busy && (this.selectedRow?.actions.includes(action) ?? false);
  }

  private act(action: FeatureConsoleAction, feedback?: string): void {
    const row = this.selectedRow;
    if (!row || !this.offers(action)) return;
    this.status = undefined;
    this.deps.intents.runAction(row, action, feedback);
  }

  // ── rendering ──────────────────────────────────────────────────────────────

  invalidate(): void {
    // Nothing cached: every render is computed from current state.
  }

  render(width: number): string[] {
    return renderConsoleFrame(
      {
        mode: this.mode,
        pane: this.pane,
        snapshot: this.snapshot,
        roster: this.roster,
        log: this.log,
        feedback: this.prompts.feedback,
        filter: this.prompts.filter,
        palette: this.palette,
        overlay: this.overlay,
        busy: this.busy,
        refreshError: this.refreshError,
        result: this.status,
        harnessDecisions: this.harnessCount,
        newFeature: this.deps.newFeature === true,
      },
      this.deps.t,
      width,
      this.deps.rows()
    );
  }

  /** Lines this roster can show at the current height, for paging. */
  private rosterCapacity(): number {
    return Math.max(1, this.deps.rows() - chromeHeight(this.snapshot, this.deps.t) - 1);
  }
}
