export class PartnerUnavailableError extends Error {
  constructor(message, { cause } = {}) {
    super(message, { cause });
    this.name = 'PartnerUnavailableError';
  }
}

export class PartnerRejectedError extends Error {
  constructor(status, body) {
    super(`Partner rejected the request with HTTP ${status}: ${JSON.stringify(body)}`);
    this.name = 'PartnerRejectedError';
    this.status = status;
    this.body = body;
  }
}

export class StatsApiClient {
  constructor({ baseUrl, apiKey, timeoutMs, failureThreshold = 3, cooldownMs = 15_000, fetchImpl = fetch, now = Date.now }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.fetchImpl = fetchImpl;
    this.now = now;

    this.consecutiveFailures = 0;
    this.cooldownUntil = 0;
    this.lastSuccessAt = null;
    this.lastFailureAt = null;
    this.lastError = null;
  }

  async getRating(playerId) {
    const response = await this.request('GET', `/players/${encodeURIComponent(playerId)}/rating`, { allowNotFound: true });
    if (response === null) {
      return null;
    }
    if (!Number.isFinite(response.rating)) {
      throw new PartnerUnavailableError(`Partner returned an invalid rating for ${playerId}: ${JSON.stringify(response)}`);
    }
    return { playerId, rating: Math.round(response.rating) };
  }

  async postMatch(matchResult) {
    try {
      const response = await this.request('POST', '/matches', { body: matchResult });
      return { duplicate: false, ratings: extractRatings(response) };
    } catch (error) {
      if (error instanceof PartnerRejectedError && error.status === 409) {
        return { duplicate: true, ratings: extractRatings(error.body) };
      }
      throw error;
    }
  }

  async subscribeToWebhooks({ url, events }) {
    return this.request('POST', '/subscriptions', { body: { url, events } });
  }

  getStatus() {
    return {
      baseUrl: this.baseUrl,
      state: this.isInCooldown() ? 'DOWN' : this.consecutiveFailures > 0 ? 'UNSTABLE' : 'UP',
      consecutiveFailures: this.consecutiveFailures,
      cooldownUntil: this.isInCooldown() ? new Date(this.cooldownUntil).toISOString() : null,
      lastSuccessAt: this.lastSuccessAt && new Date(this.lastSuccessAt).toISOString(),
      lastFailureAt: this.lastFailureAt && new Date(this.lastFailureAt).toISOString(),
      lastError: this.lastError,
    };
  }

  isInCooldown() {
    return this.now() < this.cooldownUntil;
  }

  async request(method, path, { body, allowNotFound = false } = {}) {
    if (this.isInCooldown()) {
      throw new PartnerUnavailableError('Partner API is in cooldown after repeated failures.');
    }

    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'X-API-Key': this.apiKey,
          Accept: 'application/json',
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const reason = error.name === 'TimeoutError' ? `timeout after ${this.timeoutMs} ms` : error.message;
      throw this.recordFailure(new PartnerUnavailableError(`${method} ${path} failed: ${reason}`, { cause: error }));
    }

    const responseBody = await readJson(response);

    if (response.status >= 500) {
      throw this.recordFailure(new PartnerUnavailableError(`${method} ${path} returned HTTP ${response.status}`));
    }
    this.recordSuccess();
    if (response.status === 404 && allowNotFound) {
      return null;
    }
    if (!response.ok) {
      throw new PartnerRejectedError(response.status, responseBody);
    }
    return responseBody;
  }

  recordSuccess() {
    this.consecutiveFailures = 0;
    this.cooldownUntil = 0;
    this.lastSuccessAt = this.now();
  }

  recordFailure(error) {
    this.consecutiveFailures += 1;
    this.lastFailureAt = this.now();
    this.lastError = error.message;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.cooldownUntil = this.now() + this.cooldownMs;
    }
    return error;
  }
}

async function readJson(response) {
  const text = await response.text();
  if (text === '') {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function extractRatings(responseBody) {
  const ratings = responseBody?.ratings;
  if (!ratings || typeof ratings !== 'object') {
    return null;
  }
  const validRatings = Object.entries(ratings).filter(([, rating]) => Number.isFinite(rating));
  return validRatings.length > 0 ? Object.fromEntries(validRatings.map(([playerId, rating]) => [playerId, Math.round(rating)])) : null;
}
