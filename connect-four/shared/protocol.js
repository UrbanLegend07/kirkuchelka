import { GameStatus, getResultForPlayer, getOpponentId } from './connectFour.js';

export const ClientMessageType = Object.freeze({
  AUTH: 'auth',
  QUEUE_JOIN: 'queue.join',
  QUEUE_LEAVE: 'queue.leave',
  GAME_MOVE: 'game.move',
  PONG: 'pong',
});

export const ServerMessageType = Object.freeze({
  AUTH_OK: 'auth.ok',
  PING: 'ping',
  QUEUE_STATUS: 'queue.status',
  MATCH_FOUND: 'match.found',
  GAME_STATE: 'game.state',
  GAME_OVER: 'game.over',
  PLAYER_UPDATE: 'player.update',
  NOTIFICATION: 'notification',
  ERROR: 'error',
});

export const NotificationKind = Object.freeze({
  RANK_CHANGED: 'RANK_CHANGED',
  NEW_LEADER: 'NEW_LEADER',
});

export const ProtocolErrorCode = Object.freeze({
  INVALID_JSON: 'INVALID_JSON',
  INVALID_MESSAGE: 'INVALID_MESSAGE',
  UNKNOWN_MESSAGE_TYPE: 'UNKNOWN_MESSAGE_TYPE',
  NOT_AUTHENTICATED: 'NOT_AUTHENTICATED',
  ALREADY_AUTHENTICATED: 'ALREADY_AUTHENTICATED',
  INVALID_NAME: 'INVALID_NAME',
  NAME_TAKEN: 'NAME_TAKEN',
  INVALID_RECONNECT_TOKEN: 'INVALID_RECONNECT_TOKEN',
  ALREADY_IN_QUEUE: 'ALREADY_IN_QUEUE',
  NOT_IN_QUEUE: 'NOT_IN_QUEUE',
  ALREADY_IN_GAME: 'ALREADY_IN_GAME',
  MATCH_NOT_FOUND: 'MATCH_NOT_FOUND',
});

export const ProtocolTiming = Object.freeze({
  PING_INTERVAL_MS: 15_000,
  PONG_TIMEOUT_MS: 30_000,
  RECONNECT_GRACE_PERIOD_MS: 30_000,
  TURN_TIMEOUT_MS: 30_000,
});

export const PLAYER_NAME_PATTERN = /^[A-Za-z0-9_-]{3,20}$/;

export function createMessage(type, payload = {}) {
  return JSON.stringify({ type, payload });
}

export function parseClientMessage(rawText) {
  let parsedMessage;
  try {
    parsedMessage = JSON.parse(rawText);
  } catch {
    return invalid(ProtocolErrorCode.INVALID_JSON, 'The message is not valid JSON.');
  }

  if (!isPlainObject(parsedMessage) || typeof parsedMessage.type !== 'string') {
    return invalid(ProtocolErrorCode.INVALID_MESSAGE, 'A message must be an object with a string "type".');
  }

  const type = parsedMessage.type;
  const payload = parsedMessage.payload === undefined ? {} : parsedMessage.payload;
  if (!isPlainObject(payload)) {
    return invalid(ProtocolErrorCode.INVALID_MESSAGE, '"payload" must be an object.');
  }

  const payloadValidator = CLIENT_PAYLOAD_VALIDATORS[type];
  if (!payloadValidator) {
    return invalid(ProtocolErrorCode.UNKNOWN_MESSAGE_TYPE, `Unknown message type "${type}".`);
  }

  const payloadProblem = payloadValidator(payload);
  if (payloadProblem) {
    return invalid(payloadProblem.code, payloadProblem.message);
  }

  return { ok: true, message: { type, payload } };
}

export function buildGameStatePayload({ matchId, gameState, viewerPlayerId, turnDeadline, opponentConnected = true }) {
  const lastMove = gameState.moveHistory.at(-1) ?? null;
  return {
    matchId,
    board: gameState.board,
    yourColor: gameState.playerColors[viewerPlayerId],
    currentPlayerId: gameState.currentPlayerId,
    isYourTurn: gameState.status === GameStatus.PLAYING && gameState.currentPlayerId === viewerPlayerId,
    lastMove,
    moveNumber: gameState.moveHistory.length,
    turnDeadline: gameState.status === GameStatus.PLAYING ? toIsoString(turnDeadline) : null,
    opponentConnected,
  };
}

export function buildGameOverPayload({ matchId, gameState, viewerPlayerId }) {
  return {
    matchId,
    result: getResultForPlayer(gameState, viewerPlayerId),
    reason: gameState.outcome.reason,
    winnerId: gameState.outcome.winnerId,
    opponentId: getOpponentId(gameState, viewerPlayerId),
    winningCells: gameState.outcome.winningCells,
    board: gameState.board,
  };
}

const CLIENT_PAYLOAD_VALIDATORS = {
  [ClientMessageType.AUTH]: validateAuthPayload,
  [ClientMessageType.QUEUE_JOIN]: () => null,
  [ClientMessageType.QUEUE_LEAVE]: () => null,
  [ClientMessageType.PONG]: () => null,
  [ClientMessageType.GAME_MOVE]: validateGameMovePayload,
};

function validateAuthPayload(payload) {
  const hasName = payload.name !== undefined;
  const hasReconnectToken = payload.reconnectToken !== undefined;

  if (hasName === hasReconnectToken) {
    return { code: ProtocolErrorCode.INVALID_MESSAGE, message: 'auth needs exactly one of "name" or "reconnectToken".' };
  }
  if (hasName && (typeof payload.name !== 'string' || !PLAYER_NAME_PATTERN.test(payload.name))) {
    return { code: ProtocolErrorCode.INVALID_NAME, message: 'Name must be 3–20 characters: letters, digits, "_" or "-".' };
  }
  if (hasReconnectToken && (typeof payload.reconnectToken !== 'string' || payload.reconnectToken.length === 0)) {
    return { code: ProtocolErrorCode.INVALID_MESSAGE, message: '"reconnectToken" must be a non-empty string.' };
  }
  return null;
}

function validateGameMovePayload(payload) {
  if (typeof payload.matchId !== 'string' || payload.matchId.length === 0) {
    return { code: ProtocolErrorCode.INVALID_MESSAGE, message: 'game.move needs a string "matchId".' };
  }
  if (!Number.isInteger(payload.column)) {
    return { code: ProtocolErrorCode.INVALID_MESSAGE, message: 'game.move needs a whole number "column".' };
  }
  return null;
}

function invalid(code, message) {
  return { ok: false, error: { code, message } };
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toIsoString(dateOrTimestamp) {
  if (dateOrTimestamp === undefined || dateOrTimestamp === null) {
    return null;
  }
  return new Date(dateOrTimestamp).toISOString();
}
