/**
 * In-process concurrency control and write-request idempotency guard for Budget Agent.
 *
 * IMPORTANT ARCHITECTURAL NOTE / LIMITATION:
 * This mutex serializes concurrent async mutations per tripId within the single Node.js
 * process running the development JSON repository. It does NOT provide distributed or
 * multi-process locking. Future MongoDB/production repository implementations owned by
 * the database infrastructure layer must enforce durable atomicity via multi-document
 * transactions, optimistic concurrency versioning, and unique idempotency indexes.
 */

interface CompletedWriteRecord {
  tripId: string;
  expenseId: string;
  recordedAtMs: number;
}

const MAX_COMPLETED_RECORDS = 5000;

export class BudgetWriteCoordinator {
  private readonly tripLockTails = new Map<string, Promise<void>>();
  private readonly completedWrites = new Map<string, CompletedWriteRecord>();
  private readonly activeRequestReservations = new Set<string>();

  /**
   * Acquires an exclusive FIFO async mutex lock for all ledger mutations on `tripId`.
   * Single-level lock only — callers must always invoke the returned release callback
   * inside a `finally` block to prevent deadlocks or stalled queues.
   */
  public async acquireTripLock(tripId: string): Promise<() => void> {
    const key = tripId.trim() || 'default';
    const prevTail = this.tripLockTails.get(key) ?? Promise.resolve();

    let releaseCurrent!: () => void;
    const currentTurn = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });

    const newTail = prevTail.then(() => currentTurn, () => currentTurn);
    this.tripLockTails.set(key, newTail);

    await prevTail;

    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseCurrent();
      if (this.tripLockTails.get(key) === newTail) {
        this.tripLockTails.delete(key);
      }
    };
  }

  /**
   * Attempts to place a temporary in-flight reservation for `requestId`.
   * Returns `false` if the requestId already completed against an existing persisted
   * expense or is actively in flight; otherwise returns `true`.
   */
  public tryReserveRequest(
    requestId: string,
    existingPersistedIds: Set<string>
  ): { reserved: boolean; alreadyCompleted: boolean } {
    const existing = this.completedWrites.get(requestId);
    if (existing) {
      if (existingPersistedIds.has(existing.expenseId)) {
        return { reserved: false, alreadyCompleted: true };
      }
      // Underlying repository was reset or purged; clear stale cache entry
      this.completedWrites.delete(requestId);
    }

    if (this.activeRequestReservations.has(requestId)) {
      return { reserved: false, alreadyCompleted: true };
    }

    this.activeRequestReservations.add(requestId);
    return { reserved: true, alreadyCompleted: false };
  }

  /**
   * Promotes an active reservation to a completed idempotent record once persisted.
   */
  public commitRequest(requestId: string, tripId: string, expenseId: string): void {
    this.activeRequestReservations.delete(requestId);
    if (this.completedWrites.size >= MAX_COMPLETED_RECORDS) {
      const oldestKey = this.completedWrites.keys().next().value;
      if (oldestKey !== undefined) {
        this.completedWrites.delete(oldestKey);
      }
    }
    this.completedWrites.set(requestId, {
      tripId,
      expenseId,
      recordedAtMs: Date.now()
    });
  }

  /**
   * Releases an active temporary reservation when a write fails or aborts.
   */
  public releaseRequestReservation(requestId: string): void {
    this.activeRequestReservations.delete(requestId);
  }
}

export const budgetWriteCoordinator = new BudgetWriteCoordinator();

