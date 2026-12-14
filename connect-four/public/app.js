import { GameConnection, ConnectionStatus } from './connection.js';
import { renderBoard, resetBoardAnimation } from './board.js';
import {
  ClientMessageType,
  ServerMessageType,
  NotificationKind,
  ProtocolErrorCode,
  ProtocolTiming,
  PLAYER_NAME_PATTERN,
} from '/shared/protocol.js';

const Screen = Object.freeze({
  CONNECTING: 'CONNECTING',
  LOGIN: 'LOGIN',
  LOBBY: 'LOBBY',
  QUEUED: 'QUEUED',
  IN_GAME: 'IN_GAME',
  GAME_OVER: 'GAME_OVER',
});

const ERROR_TEXTS = {
  NOT_YOUR_TURN: "It's your opponent's move.",
  COLUMN_FULL: 'That column is full.',
  COLUMN_OUT_OF_RANGE: 'That column does not exist.',
  GAME_ALREADY_FINISHED: 'The game is already over.',
  NAME_TAKEN: 'A player with this name is online right now. Pick another name.',
  INVALID_NAME: 'Use 3–20 characters: a–z, 0–9, _ and -.',
  INVALID_RECONNECT_TOKEN: 'Your session expired. Sign in again.',
  ALREADY_IN_QUEUE: 'You are already in the queue.',
  ALREADY_IN_GAME: 'You are already in a game.',
};

const GAME_END_REASON_TEXTS = {
  FOUR_IN_A_ROW: 'Four in a row.',
  BOARD_FULL: 'The board is full.',
  TIMEOUT: 'Time ran out.',
  DISCONNECT: 'A player left and did not come back.',
  RESIGN: 'A player resigned.',
};

const RESULT_TITLES = { WIN: 'You won', LOSS: 'You lost', DRAW: 'Draw' };
const RATING_NOTES = {
  CACHE: 'Stats service is offline. Showing your last known rating.',
  DEFAULT: 'New player: you start at 1000 ELO.',
};
const RANK_LABELS = { BRONZE: 'Bronze', SILVER: 'Silver', GOLD: 'Gold', DIAMOND: 'Diamond' };
const COLUMN_LETTERS = 'abcdefg';

const IDLE_BOARD = [
  [null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null],
  [null, null, null, 'YELLOW', null, null, null],
  [null, null, 'RED', 'RED', null, null, null],
  [null, 'YELLOW', 'YELLOW', 'RED', null, null, null],
  ['RED', 'YELLOW', 'RED', 'YELLOW', 'RED', null, null],
];

const appState = {
  screen: Screen.LOGIN,
  player: null,
  queueStatus: null,
  match: null,
  gameState: null,
  gameOver: null,
  moves: [],
  ratingChange: null,
};

const elements = findElements();

const serverUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
const connection = new GameConnection(serverUrl, {
  onMessage: handleServerMessage,
  onStatusChange: handleConnectionStatusChange,
});

startApp();

function startApp() {
  bindUserActions();
  setInterval(updateClocks, 200);

  if (connection.hasSavedSession()) {
    appState.screen = Screen.CONNECTING;
    connection.connectWithSavedSession();
  } else {
    appState.screen = Screen.LOGIN;
  }
  render();
}

function handleServerMessage(type, payload) {
  switch (type) {
    case ServerMessageType.AUTH_OK:
      appState.player = {
        playerId: payload.playerId,
        name: payload.name,
        rating: payload.rating,
        ratingSource: payload.ratingSource,
      };
      appState.screen = payload.activeMatchId ? Screen.CONNECTING : Screen.LOBBY;
      break;

    case ServerMessageType.QUEUE_STATUS:
      appState.queueStatus = payload;
      appState.screen = payload.state === 'QUEUED' ? Screen.QUEUED : Screen.LOBBY;
      break;

    case ServerMessageType.MATCH_FOUND:
      appState.match = { matchId: payload.matchId, opponent: payload.opponent, yourColor: payload.yourColor };
      appState.gameState = null;
      appState.gameOver = null;
      appState.moves = [];
      appState.ratingChange = null;
      resetBoardAnimation();
      appState.screen = Screen.IN_GAME;
      break;

    case ServerMessageType.GAME_STATE:
      appState.gameState = payload;
      recordMove(payload);
      appState.screen = Screen.IN_GAME;
      break;

    case ServerMessageType.GAME_OVER:
      appState.gameOver = payload;
      appState.screen = Screen.GAME_OVER;
      break;

    case ServerMessageType.ERROR:
      handleServerError(payload);
      break;

    case ServerMessageType.PLAYER_UPDATE:
      if (appState.player) {
        appState.player = { ...appState.player, rating: payload.rating, ratingSource: payload.ratingSource };
      }
      if (payload.ratingChange && appState.screen === Screen.GAME_OVER) {
        appState.ratingChange = { change: payload.ratingChange, rating: payload.rating };
      } else if (payload.ratingChange) {
        showToast(`Rating ${formatChange(payload.ratingChange)} → ${payload.rating}`, payload.ratingChange > 0 ? 'success' : 'info');
      }
      break;

    case ServerMessageType.NOTIFICATION:
      showNotification(payload);
      break;

    default:
      console.warn('Unknown message from server:', type, payload);
  }
  render();
}

function recordMove({ lastMove, moveNumber }) {
  if (lastMove && moveNumber > appState.moves.length) {
    appState.moves.push({ number: moveNumber, color: lastMove.color, column: lastMove.column });
  }
}

function handleServerError(errorPayload) {
  const text = ERROR_TEXTS[errorPayload.code] ?? errorPayload.message ?? 'Something went wrong.';

  if (errorPayload.relatesTo === ClientMessageType.AUTH) {
    appState.screen = Screen.LOGIN;
    showLoginError(text);
    render();
    return;
  }
  if (errorPayload.code === ProtocolErrorCode.NOT_AUTHENTICATED) {
    appState.screen = Screen.LOGIN;
  }
  showToast(text, 'error');
}

function handleConnectionStatusChange(status) {
  const bannerTexts = {
    [ConnectionStatus.CONNECTING]: 'Connecting…',
    [ConnectionStatus.RECONNECTING]: 'Connection lost. Reconnecting…',
  };
  const bannerText = bannerTexts[status];
  elements.connectionBanner.hidden = !bannerText;
  elements.connectionBanner.textContent = bannerText ?? '';

  if (status === ConnectionStatus.DISCONNECTED && appState.screen !== Screen.LOGIN) {
    appState.screen = Screen.LOGIN;
    appState.player = null;
    render();
  }
}

function bindUserActions() {
  elements.loginForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const playerName = elements.loginNameInput.value.trim();
    if (!PLAYER_NAME_PATTERN.test(playerName)) {
      showLoginError(ERROR_TEXTS.INVALID_NAME);
      return;
    }
    hideLoginError();
    appState.screen = Screen.CONNECTING;
    render();
    connection.connectWithName(playerName);
  });

  elements.findOpponentButton.addEventListener('click', () => sendOrWarn(ClientMessageType.QUEUE_JOIN));
  elements.leaveQueueButton.addEventListener('click', () => sendOrWarn(ClientMessageType.QUEUE_LEAVE));
  elements.playAgainButton.addEventListener('click', () => sendOrWarn(ClientMessageType.QUEUE_JOIN));

  elements.backToLobbyButton.addEventListener('click', () => {
    appState.screen = Screen.LOBBY;
    render();
  });

  elements.logoutButton.addEventListener('click', () => {
    connection.disconnectAndForgetSession();
    appState.player = null;
    appState.screen = Screen.LOGIN;
    render();
  });
}

function handleColumnClick(column) {
  if (!appState.gameState?.isYourTurn) {
    return;
  }
  sendOrWarn(ClientMessageType.GAME_MOVE, { matchId: appState.gameState.matchId, column });
}

function sendOrWarn(type, payload) {
  const wasSent = connection.send(type, payload);
  if (!wasSent) {
    showToast('Not connected to the server. Try again in a moment.', 'error');
  }
}

function render() {
  const screenElements = {
    [Screen.CONNECTING]: elements.screenConnecting,
    [Screen.LOGIN]: elements.screenLogin,
    [Screen.LOBBY]: elements.screenLobby,
    [Screen.QUEUED]: elements.screenQueue,
    [Screen.IN_GAME]: elements.screenGame,
    [Screen.GAME_OVER]: elements.screenGame,
  };
  for (const screenElement of new Set(Object.values(screenElements))) {
    screenElement.hidden = screenElement !== screenElements[appState.screen];
  }

  renderPlayerBadge();
  if (appState.screen === Screen.LOBBY) renderLobby();
  if (appState.screen === Screen.QUEUED) renderQueue();

  const isGameScreen = appState.screen === Screen.IN_GAME || appState.screen === Screen.GAME_OVER;
  if (isGameScreen && appState.match) {
    renderGame();
  } else {
    renderIdleBoard();
  }
}

function renderIdleBoard() {
  renderBoard(elements.board, { board: IDLE_BOARD, canMove: false, yourColor: null, lastMove: null, onColumnClick() {} });
}

function renderPlayerBadge() {
  const player = appState.player;
  elements.playerBadge.hidden = !player;
  if (!player) return;
  elements.playerBadgeName.textContent = player.name;
  elements.playerBadgeRating.textContent = `${player.rating} ELO`;
}

function renderLobby() {
  const player = appState.player;
  elements.lobbyName.textContent = player.name;
  elements.lobbyRating.textContent = player.rating;

  const ratingNote = RATING_NOTES[player.ratingSource];
  elements.lobbyRatingNote.hidden = !ratingNote;
  elements.lobbyRatingNote.textContent = ratingNote ?? '';
}

function renderQueue() {
  const queueStatus = appState.queueStatus;
  if (!queueStatus) return;

  elements.queueWaitingSeconds.textContent = queueStatus.waitingSeconds;
  elements.queuePlayerCount.textContent = queueStatus.playersInQueue ?? '–';

  const range = queueStatus.ratingRange;
  const yourRating = queueStatus.yourRating ?? appState.player?.rating;
  if (!range || yourRating === undefined) return;

  const trackMin = yourRating - 500;
  const trackWidth = 1000;
  const toPercent = (rating) => Math.min(100, Math.max(0, ((rating - trackMin) / trackWidth) * 100));

  elements.ratingRangeWindow.style.left = `${toPercent(range.min)}%`;
  elements.ratingRangeWindow.style.width = `${toPercent(range.max) - toPercent(range.min)}%`;
  elements.ratingRangeYou.style.left = `${toPercent(yourRating)}%`;
  elements.ratingRangeMin.textContent = range.min;
  elements.ratingRangeMax.textContent = range.max;
}

function renderGame() {
  const { match, gameState, gameOver } = appState;

  const yourColor = match.yourColor;
  const opponentColor = yourColor === 'RED' ? 'YELLOW' : 'RED';
  elements.youDisc.className = `mini-disc disc-${yourColor.toLowerCase()}`;
  elements.opponentDisc.className = `mini-disc disc-${opponentColor.toLowerCase()}`;
  elements.youName.textContent = `${appState.player?.name ?? ''} (you)`;
  elements.youRating.textContent = `${appState.player?.rating ?? ''} ELO`;
  elements.opponentName.textContent = match.opponent.name;
  elements.opponentRating.textContent = `${match.opponent.rating} ELO`;

  const isGameOver = appState.screen === Screen.GAME_OVER && Boolean(gameOver);
  const board = isGameOver ? gameOver.board : gameState?.board;
  if (!board) return;

  const isYourTurn = !isGameOver && Boolean(gameState?.isYourTurn);
  elements.youCard.classList.toggle('on-turn', isYourTurn);
  elements.opponentCard.classList.toggle('on-turn', !isGameOver && !isYourTurn);
  elements.opponentOffline.hidden = isGameOver || gameState?.opponentConnected !== false;
  elements.turnIndicator.textContent = isGameOver ? '' : isYourTurn ? 'Your move' : "Opponent's move";
  elements.turnIndicator.classList.toggle('is-you', isYourTurn);

  renderBoard(elements.board, {
    board,
    canMove: isYourTurn,
    yourColor,
    lastMove: gameState?.lastMove ?? null,
    winningCells: isGameOver ? gameOver.winningCells : [],
    onColumnClick: handleColumnClick,
  });

  renderMoveList();

  elements.gameResult.hidden = !isGameOver;
  if (isGameOver) {
    elements.gameOverTitle.textContent = RESULT_TITLES[gameOver.result];
    elements.gameOverTitle.dataset.result = gameOver.result;
    elements.gameOverReason.textContent = GAME_END_REASON_TEXTS[gameOver.reason] ?? '';
  }
  renderRatingChange(isGameOver ? appState.ratingChange : null);
  updateClocks();
}

function renderRatingChange(ratingChange) {
  elements.resultRating.hidden = !ratingChange;
  if (!ratingChange) return;
  const changeElement = document.createElement('span');
  changeElement.className = ratingChange.change > 0 ? 'up' : 'down';
  changeElement.textContent = formatChange(ratingChange.change);
  elements.resultRating.replaceChildren(`${ratingChange.rating} ELO `, changeElement);
}

function formatChange(change) {
  return change > 0 ? `+${change}` : String(change);
}

function renderMoveList() {
  const rows = [];
  for (let index = 0; index < appState.moves.length; index += 2) {
    const item = document.createElement('li');
    const number = document.createElement('span');
    number.className = 'move-number num';
    number.textContent = `${index / 2 + 1}.`;
    item.append(number, moveCell(appState.moves[index]), moveCell(appState.moves[index + 1]));
    rows.push(item);
  }
  if (rows.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'move-list-empty';
    empty.textContent = 'No moves yet.';
    rows.push(empty);
  }
  elements.moveList.replaceChildren(...rows);
  elements.moveList.scrollTop = elements.moveList.scrollHeight;
}

function moveCell(move) {
  const cell = document.createElement('span');
  if (!move) return cell;
  cell.className = 'move';
  cell.classList.toggle('is-last', move === appState.moves.at(-1));
  cell.style.setProperty('--dot', move.color === 'RED' ? 'var(--red)' : 'var(--yellow)');
  cell.textContent = COLUMN_LETTERS[move.column];
  return cell;
}

function updateClocks() {
  const gameState = appState.gameState;
  const fullTurn = formatClock(ProtocolTiming.TURN_TIMEOUT_MS);
  const isRunning = appState.screen === Screen.IN_GAME && gameState?.turnDeadline;
  if (!isRunning) {
    elements.youClock.textContent = fullTurn;
    elements.opponentClock.textContent = fullTurn;
    return;
  }
  const remainingMs = Math.max(0, Date.parse(gameState.turnDeadline) - Date.now());
  const [activeClock, idleClock] = gameState.isYourTurn
    ? [elements.youClock, elements.opponentClock]
    : [elements.opponentClock, elements.youClock];
  activeClock.textContent = formatClock(remainingMs);
  activeClock.classList.toggle('urgent', remainingMs <= 5000);
  idleClock.textContent = fullTurn;
  idleClock.classList.remove('urgent');
}

function formatClock(milliseconds) {
  const totalSeconds = Math.ceil(milliseconds / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function showToast(text, kind = 'info', durationMs = 3500) {
  const toastElement = document.createElement('div');
  toastElement.className = `toast toast-${kind}`;
  toastElement.textContent = text;
  elements.toastArea.append(toastElement);
  setTimeout(() => toastElement.remove(), durationMs);
}

function showNotification({ kind, data }) {
  if (kind === NotificationKind.RANK_CHANGED) {
    const newRank = RANK_LABELS[data.newRank] ?? data.newRank;
    const oldRank = RANK_LABELS[data.oldRank] ?? data.oldRank;
    const isPromotion = Object.keys(RANK_LABELS).indexOf(data.newRank) > Object.keys(RANK_LABELS).indexOf(data.oldRank);
    showToast(isPromotion ? `Promoted to ${newRank}` : `Rank ${oldRank} → ${newRank}`, isPromotion ? 'success' : 'info', 6000);
  } else if (kind === NotificationKind.NEW_LEADER) {
    const isYou = data.playerId === appState.player?.playerId;
    showToast(
      isYou ? `You are #1 on the leaderboard (${data.rating} ELO)` : `New #1 on the leaderboard: ${data.playerId} (${data.rating} ELO)`,
      isYou ? 'success' : 'info',
      6000,
    );
  } else {
    console.info('Unknown notification:', kind, data);
  }
}

function showLoginError(text) {
  elements.loginError.textContent = text;
  elements.loginError.hidden = false;
}

function hideLoginError() {
  elements.loginError.hidden = true;
}

function findElements() {
  const byId = (id) => document.getElementById(id);
  return {
    connectionBanner: byId('connection-banner'),
    toastArea: byId('toast-area'),
    playerBadge: byId('player-badge'),
    playerBadgeName: byId('player-badge-name'),
    playerBadgeRating: byId('player-badge-rating'),
    logoutButton: byId('logout-button'),
    board: byId('board'),
    screenConnecting: byId('screen-connecting'),
    screenLogin: byId('screen-login'),
    screenLobby: byId('screen-lobby'),
    screenQueue: byId('screen-queue'),
    screenGame: byId('screen-game'),
    loginForm: byId('login-form'),
    loginNameInput: byId('login-name-input'),
    loginError: byId('login-error'),
    lobbyName: byId('lobby-name'),
    lobbyRating: byId('lobby-rating'),
    lobbyRatingNote: byId('lobby-rating-note'),
    findOpponentButton: byId('find-opponent-button'),
    queueWaitingSeconds: byId('queue-waiting-seconds'),
    queuePlayerCount: byId('queue-player-count'),
    ratingRangeWindow: byId('rating-range-window'),
    ratingRangeYou: byId('rating-range-you'),
    ratingRangeMin: byId('rating-range-min'),
    ratingRangeMax: byId('rating-range-max'),
    leaveQueueButton: byId('leave-queue-button'),
    youCard: byId('you-card'),
    youDisc: byId('you-disc'),
    youName: byId('you-name'),
    youRating: byId('you-rating'),
    youClock: byId('you-clock'),
    opponentCard: byId('opponent-card'),
    opponentName: byId('opponent-name'),
    opponentRating: byId('opponent-rating'),
    opponentOffline: byId('opponent-offline'),
    opponentDisc: byId('opponent-disc'),
    opponentClock: byId('opponent-clock'),
    turnIndicator: byId('turn-indicator'),
    moveList: byId('move-list'),
    gameResult: byId('game-result'),
    gameOverTitle: byId('game-over-title'),
    gameOverReason: byId('game-over-reason'),
    resultRating: byId('result-rating'),
    playAgainButton: byId('play-again-button'),
    backToLobbyButton: byId('back-to-lobby-button'),
  };
}
