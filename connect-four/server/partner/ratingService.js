import { RatingSource } from '../players/playerRegistry.js';
import { PartnerUnavailableError } from './statsApiClient.js';

export class RatingService {
  constructor({ statsClient, store, defaultRating, now = Date.now, logger = console }) {
    this.statsClient = statsClient;
    this.store = store;
    this.defaultRating = defaultRating;
    this.now = now;
    this.logger = logger;
    this.cache = new Map();
  }

  async load() {
    const savedCache = await this.store.read({});
    this.cache = new Map(Object.entries(savedCache));
  }

  async getRating(playerId) {
    try {
      const partnerAnswer = await this.statsClient.getRating(playerId);
      if (partnerAnswer === null) {
        return { rating: this.defaultRating, ratingSource: RatingSource.DEFAULT };
      }
      this.remember(playerId, partnerAnswer.rating);
      return { rating: partnerAnswer.rating, ratingSource: RatingSource.PARTNER };
    } catch (error) {
      const level = error instanceof PartnerUnavailableError ? 'warn' : 'error';
      this.logger[level](`[rating] ${playerId}: partner rating not available (${error.message})`);
      return this.getFallbackRating(playerId);
    }
  }

  async refreshPlayerRating(player) {
    if (player.isBot) {
      return player;
    }
    const { rating, ratingSource } = await this.getRating(player.playerId);
    player.rating = rating;
    player.ratingSource = ratingSource;
    return player;
  }

  getFallbackRating(playerId) {
    const cachedEntry = this.cache.get(playerId);
    return cachedEntry
      ? { rating: cachedEntry.rating, ratingSource: RatingSource.CACHE }
      : { rating: this.defaultRating, ratingSource: RatingSource.DEFAULT };
  }

  remember(playerId, rating) {
    this.cache.set(playerId, { rating, updatedAt: new Date(this.now()).toISOString() });
    this.store.write(Object.fromEntries(this.cache)).catch((error) => {
      this.logger.error('[rating] could not save the rating cache:', error.message);
    });
  }
}
