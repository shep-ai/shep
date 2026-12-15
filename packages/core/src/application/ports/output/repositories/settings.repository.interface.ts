/**
 * Settings Repository Interface
 *
 * Output port for Settings persistence operations.
 * Implementations handle database-specific logic (SQLite, etc.).
 *
 * Following Clean Architecture:
 * - Domain and Application layers depend on this interface
 * - Infrastructure layer provides concrete implementations
 */

import type {
  FleetBreakerTrip,
  FleetQueuePause,
  Settings,
} from '../../../../domain/generated/output.js';

/**
 * Repository interface for Settings entity persistence.
 *
 * Implementations must:
 * - Enforce singleton pattern (only one Settings record allowed)
 * - Handle database connection management
 * - Provide thread-safe operations
 */
export interface ISettingsRepository {
  /**
   * Initialize settings for the first time.
   * Creates a new Settings record in the database.
   *
   * @param settings - The settings to initialize with
   * @throws Error if settings already exist (singleton constraint)
   */
  initialize(settings: Settings): Promise<void>;

  /**
   * Load existing settings from the database.
   *
   * @returns The existing Settings or null if not initialized
   */
  load(): Promise<Settings | null>;

  /**
   * Update existing settings in the database.
   *
   * @param settings - The updated settings to persist
   * @throws Error if settings don't exist (must initialize first)
   */
  update(settings: Settings): Promise<void>;

  /**
   * Record a fleet circuit breaker trip exactly once (spec 152).
   *
   * Lands only when no trip is open and the stored acknowledgement is still
   * the one the caller judged against; also parks the queue when `pause` is
   * given and no pause is already in force. `update()` never writes the trip.
   *
   * @returns true only for the caller whose write landed
   */
  recordBreakerTrip(input: RecordBreakerTripInput): Promise<boolean>;
}

/** Input to {@link ISettingsRepository.recordBreakerTrip}. */
export interface RecordBreakerTripInput {
  trip: FleetBreakerTrip;
  /** Park the queue too (auto-pause on). Omit to record the trip only. */
  pause?: FleetQueuePause;
  /** `workflow.breakerAcknowledgedAt` exactly as the caller read it (undefined = never). */
  judgedAgainstAcknowledgedAt: Date | string | undefined | null;
}
