import { PartnerRejectedError } from './statsApiClient.js';

export const DEFAULT_RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
const MAX_REJECTED_ENTRIES = 50;

export class MatchResultOutbox {
  constructor({ statsClient, store, onDelivered = () => {}, retryDelaysMs = DEFAULT_RETRY_DELAYS_MS, now = Date.now, logger = console }) {
    this.statsClient = statsClient;
    this.store = store;
    this.onDelivered = onDelivered;
    this.retryDelaysMs = retryDelaysMs;
    this.now = now;
    this.logger = logger;

    this.pendingEntries = [];
    this.rejectedEntries = [];
    this.deliveredCount = 0;
    this.isDelivering = false;
    this.intervalId = null;
  }

  async load() {
    const saved = await this.store.read({ pending: [], rejected: [] });
    this.pendingEntries = saved.pending ?? [];
    this.rejectedEntries = saved.rejected ?? [];
    if (this.pendingEntries.length > 0) {
      this.logger.info(`[outbox] loaded ${this.pendingEntries.length} unsent match result(s)`);
    }
  }

  start(intervalMs) {
    this.intervalId = setInterval(() => this.deliverDueEntries(), intervalMs);
  }

  stop() {
    clearInterval(this.intervalId);
  }

  async add(matchResult) {
    const alreadyPending = this.pendingEntries.some((entry) => entry.matchResult.matchId === matchResult.matchId);
    if (!alreadyPending) {
      this.pendingEntries.push({
        matchResult,
        attempts: 0,
        createdAt: new Date(this.now()).toISOString(),
        nextAttemptAt: this.now(),
        lastError: null,
      });
      await this.save();
    }
    await this.deliverDueEntries();
  }

  async deliverDueEntries() {
    if (this.isDelivering) {
      this.isDeliveryRequested = true;
      return;
    }
    if (this.statsClient.isInCooldown?.()) {
      return;
    }
    this.isDelivering = true;
    try {
      do {
        this.isDeliveryRequested = false;
        const dueEntries = this.pendingEntries.filter((entry) => entry.nextAttemptAt <= this.now());
        for (const entry of dueEntries) {
          const isPartnerAvailable = await this.deliver(entry);
          if (!isPartnerAvailable) {
            this.isDeliveryRequested = false;
            break;
          }
        }
        await this.save();
      } while (this.isDeliveryRequested);
    } finally {
      this.isDelivering = false;
    }
  }

  async deliver(entry) {
    const matchId = entry.matchResult.matchId;
    entry.attempts += 1;
    try {
      const answer = await this.statsClient.postMatch(entry.matchResult);
      this.removePending(entry);
      this.deliveredCount += 1;
      this.logger.info(`[outbox] ${matchId} delivered${answer.duplicate ? ' (partner already had it)' : ''} after ${entry.attempts} attempt(s)`);
      this.onDelivered(entry.matchResult, answer);
      return true;
    } catch (error) {
      if (error instanceof PartnerRejectedError) {
        this.removePending(entry);
        this.rejectedEntries = [...this.rejectedEntries, { ...entry, lastError: error.message, rejectedAt: new Date(this.now()).toISOString() }]
          .slice(-MAX_REJECTED_ENTRIES);
        this.logger.error(`[outbox] ${matchId} rejected by the partner, not retrying: ${error.message}`);
        return true;
      }
      entry.lastError = error.message;
      entry.nextAttemptAt = this.now() + this.getRetryDelay(entry.attempts);
      this.logger.warn(`[outbox] ${matchId} not delivered (attempt ${entry.attempts}), next try in ${this.getRetryDelay(entry.attempts) / 1000} s: ${error.message}`);
      return false;
    }
  }

  getRetryDelay(attempts) {
    return this.retryDelaysMs[Math.min(attempts - 1, this.retryDelaysMs.length - 1)];
  }

  removePending(entry) {
    this.pendingEntries = this.pendingEntries.filter((pendingEntry) => pendingEntry !== entry);
  }

  async save() {
    try {
      await this.store.write({ pending: this.pendingEntries, rejected: this.rejectedEntries });
    } catch (error) {
      this.logger.error('[outbox] could not save:', error.message);
    }
  }

  getStatus() {
    return {
      pending: this.pendingEntries.length,
      delivered: this.deliveredCount,
      rejected: this.rejectedEntries.length,
      oldestPendingSince: this.pendingEntries[0]?.createdAt ?? null,
      nextAttemptAt: this.pendingEntries.length > 0
        ? new Date(Math.min(...this.pendingEntries.map((entry) => entry.nextAttemptAt))).toISOString()
        : null,
    };
  }
}
