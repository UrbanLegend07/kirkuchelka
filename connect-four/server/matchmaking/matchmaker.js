export function getRatingTolerance(waitingMs, settings) {
  const waitingSeconds = Math.floor(Math.max(0, waitingMs) / 1000);
  return Math.min(settings.initialTolerance + settings.tolerancePerSecond * waitingSeconds, settings.maxTolerance);
}

export function getRatingRange(rating, waitingMs, settings) {
  const tolerance = getRatingTolerance(waitingMs, settings);
  return { min: rating - tolerance, max: rating + tolerance };
}

export function findPairs(queuedPlayers, nowMs, settings) {
  const playersByWaitingTime = [...queuedPlayers].sort((first, second) => first.queuedAt - second.queuedAt);
  const pairedPlayerIds = new Set();
  const pairs = [];

  for (const player of playersByWaitingTime) {
    if (pairedPlayerIds.has(player.playerId)) {
      continue;
    }
    const playerTolerance = getRatingTolerance(nowMs - player.queuedAt, settings);

    let bestOpponent = null;
    let bestRatingDifference = Infinity;
    for (const candidate of playersByWaitingTime) {
      if (candidate.playerId === player.playerId || pairedPlayerIds.has(candidate.playerId)) {
        continue;
      }
      const ratingDifference = Math.abs(candidate.rating - player.rating);
      const candidateTolerance = getRatingTolerance(nowMs - candidate.queuedAt, settings);
      const isAcceptableForBoth = ratingDifference <= playerTolerance && ratingDifference <= candidateTolerance;

      if (isAcceptableForBoth && ratingDifference < bestRatingDifference) {
        bestOpponent = candidate;
        bestRatingDifference = ratingDifference;
      }
    }

    if (bestOpponent) {
      pairedPlayerIds.add(player.playerId);
      pairedPlayerIds.add(bestOpponent.playerId);
      pairs.push([player, bestOpponent]);
    }
  }
  return pairs;
}
