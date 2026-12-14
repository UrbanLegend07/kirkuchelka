export const DEFAULT_ROW_COUNT = 6;
export const DEFAULT_COLUMN_COUNT = 7;
export const DEFAULT_WIN_LENGTH = 4;

export const GameStatus = Object.freeze({
  PLAYING: 'PLAYING',
  FINISHED: 'FINISHED',
});

export const DiscColor = Object.freeze({
  RED: 'RED',
  YELLOW: 'YELLOW',
});

export const GameOutcomeType = Object.freeze({
  WIN: 'WIN',
  DRAW: 'DRAW',
});

export const GameEndReason = Object.freeze({
  FOUR_IN_A_ROW: 'FOUR_IN_A_ROW',
  BOARD_FULL: 'BOARD_FULL',
  TIMEOUT: 'TIMEOUT',
  DISCONNECT: 'DISCONNECT',
  RESIGN: 'RESIGN',
});

export const MoveErrorCode = Object.freeze({
  GAME_ALREADY_FINISHED: 'GAME_ALREADY_FINISHED',
  NOT_A_PLAYER: 'NOT_A_PLAYER',
  NOT_YOUR_TURN: 'NOT_YOUR_TURN',
  INVALID_MOVE_FORMAT: 'INVALID_MOVE_FORMAT',
  COLUMN_OUT_OF_RANGE: 'COLUMN_OUT_OF_RANGE',
  COLUMN_FULL: 'COLUMN_FULL',
});

const LINE_DIRECTIONS = [
  { rowStep: 0, columnStep: 1 },
  { rowStep: 1, columnStep: 0 },
  { rowStep: 1, columnStep: 1 },
  { rowStep: 1, columnStep: -1 },
];

export function createGame({
  firstPlayerId,
  secondPlayerId,
  rowCount = DEFAULT_ROW_COUNT,
  columnCount = DEFAULT_COLUMN_COUNT,
  winLength = DEFAULT_WIN_LENGTH,
}) {
  if (!firstPlayerId || !secondPlayerId) {
    throw new Error('createGame needs both firstPlayerId and secondPlayerId.');
  }
  if (firstPlayerId === secondPlayerId) {
    throw new Error('A player cannot play against themselves.');
  }

  const emptyBoard = Array.from({ length: rowCount }, () => Array(columnCount).fill(null));

  return {
    rowCount,
    columnCount,
    winLength,
    board: emptyBoard,
    playerIds: [firstPlayerId, secondPlayerId],
    playerColors: {
      [firstPlayerId]: DiscColor.RED,
      [secondPlayerId]: DiscColor.YELLOW,
    },
    currentPlayerId: firstPlayerId,
    moveHistory: [],
    status: GameStatus.PLAYING,
    outcome: null,
  };
}

export function applyMove(state, playerId, move) {
  if (state.status === GameStatus.FINISHED) {
    return moveRejected(MoveErrorCode.GAME_ALREADY_FINISHED, 'The game is already over.');
  }
  if (!isPlayerInGame(state, playerId)) {
    return moveRejected(MoveErrorCode.NOT_A_PLAYER, 'You are not a player in this game.');
  }
  if (playerId !== state.currentPlayerId) {
    return moveRejected(MoveErrorCode.NOT_YOUR_TURN, 'Wait for your opponent to move.');
  }
  if (!move || typeof move !== 'object' || !Number.isInteger(move.column)) {
    return moveRejected(MoveErrorCode.INVALID_MOVE_FORMAT, 'A move must contain a whole number "column".');
  }

  const column = move.column;
  if (column < 0 || column >= state.columnCount) {
    return moveRejected(
      MoveErrorCode.COLUMN_OUT_OF_RANGE,
      `Column must be between 0 and ${state.columnCount - 1}.`,
    );
  }

  const landingRow = findLandingRow(state.board, column);
  if (landingRow === null) {
    return moveRejected(MoveErrorCode.COLUMN_FULL, 'This column is full, choose another one.');
  }

  const color = state.playerColors[playerId];
  const newBoard = state.board.map((row) => [...row]);
  newBoard[landingRow][column] = color;

  const newMove = { playerId, color, row: landingRow, column };
  const newMoveHistory = [...state.moveHistory, newMove];
  const baseNewState = { ...state, board: newBoard, moveHistory: newMoveHistory };

  const winningCells = findWinningCells(newBoard, landingRow, column, state.winLength);
  if (winningCells !== null) {
    return {
      ok: true,
      state: finishGame(baseNewState, {
        type: GameOutcomeType.WIN,
        winnerId: playerId,
        reason: GameEndReason.FOUR_IN_A_ROW,
        winningCells,
      }),
    };
  }

  const totalCellCount = state.rowCount * state.columnCount;
  if (newMoveHistory.length === totalCellCount) {
    return {
      ok: true,
      state: finishGame(baseNewState, {
        type: GameOutcomeType.DRAW,
        winnerId: null,
        reason: GameEndReason.BOARD_FULL,
        winningCells: [],
      }),
    };
  }

  return {
    ok: true,
    state: { ...baseNewState, currentPlayerId: getOpponentId(state, playerId) },
  };
}

export function forfeitGame(state, losingPlayerId, reason) {
  if (state.status === GameStatus.FINISHED) {
    return moveRejected(MoveErrorCode.GAME_ALREADY_FINISHED, 'The game is already over.');
  }
  if (!isPlayerInGame(state, losingPlayerId)) {
    return moveRejected(MoveErrorCode.NOT_A_PLAYER, 'This player is not in the game.');
  }

  return {
    ok: true,
    state: finishGame(state, {
      type: GameOutcomeType.WIN,
      winnerId: getOpponentId(state, losingPlayerId),
      reason,
      winningCells: [],
    }),
  };
}

export function getAvailableColumns(state) {
  const availableColumns = [];
  for (let column = 0; column < state.columnCount; column++) {
    if (findLandingRow(state.board, column) !== null) {
      availableColumns.push(column);
    }
  }
  return availableColumns;
}

export function getOpponentId(state, playerId) {
  return state.playerIds.find((otherPlayerId) => otherPlayerId !== playerId);
}

export function getResultForPlayer(state, playerId) {
  assertGameFinished(state);
  if (state.outcome.type === GameOutcomeType.DRAW) {
    return 'DRAW';
  }
  return state.outcome.winnerId === playerId ? 'WIN' : 'LOSS';
}

export function toMatchResult(state, playerAId, playerBId) {
  assertGameFinished(state);
  if (state.outcome.type === GameOutcomeType.DRAW) {
    return 'DRAW';
  }
  if (state.outcome.winnerId === playerAId) {
    return 'A_WIN';
  }
  if (state.outcome.winnerId === playerBId) {
    return 'B_WIN';
  }
  throw new Error('The winner is neither player A nor player B.');
}

function findLandingRow(board, column) {
  for (let row = board.length - 1; row >= 0; row--) {
    if (board[row][column] === null) {
      return row;
    }
  }
  return null;
}

export function findWinningCells(board, row, column, winLength) {
  const color = board[row][column];
  if (color === null) {
    return null;
  }

  for (const direction of LINE_DIRECTIONS) {
    const cellsBackward = collectSameColorCells(board, row, column, -direction.rowStep, -direction.columnStep, color);
    const cellsForward = collectSameColorCells(board, row, column, direction.rowStep, direction.columnStep, color);
    const lineCells = [...cellsBackward.reverse(), { row, column }, ...cellsForward];

    if (lineCells.length >= winLength) {
      return lineCells;
    }
  }
  return null;
}

function collectSameColorCells(board, startRow, startColumn, rowStep, columnStep, color) {
  const cells = [];
  let currentRow = startRow + rowStep;
  let currentColumn = startColumn + columnStep;

  while (isInsideBoard(board, currentRow, currentColumn) && board[currentRow][currentColumn] === color) {
    cells.push({ row: currentRow, column: currentColumn });
    currentRow += rowStep;
    currentColumn += columnStep;
  }
  return cells;
}

function isInsideBoard(board, row, column) {
  return row >= 0 && row < board.length && column >= 0 && column < board[0].length;
}

function isPlayerInGame(state, playerId) {
  return state.playerIds.includes(playerId);
}

function finishGame(state, outcome) {
  return { ...state, status: GameStatus.FINISHED, currentPlayerId: null, outcome };
}

function moveRejected(code, message) {
  return { ok: false, error: { code, message } };
}

function assertGameFinished(state) {
  if (state.status !== GameStatus.FINISHED) {
    throw new Error('The game is not finished yet.');
  }
}
