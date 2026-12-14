let lastAnimatedMoveKey = null;

export function renderBoard(boardElement, { board, canMove, yourColor, lastMove, winningCells = [], onColumnClick }) {
  const rowCount = board.length;
  const columnCount = board[0].length;
  const winningCellKeys = new Set(winningCells.map((cell) => cellKey(cell.row, cell.column)));

  const lastMoveKey = lastMove ? `${lastMove.row}:${lastMove.column}:${lastMove.color}` : null;
  const shouldAnimateLastMove = lastMoveKey !== null && lastMoveKey !== lastAnimatedMoveKey;
  lastAnimatedMoveKey = lastMoveKey;

  boardElement.replaceChildren();
  boardElement.dataset.previewColor = (yourColor ?? '').toLowerCase();

  for (let column = 0; column < columnCount; column++) {
    const isColumnFull = board[0][column] !== null;

    const columnButton = document.createElement('button');
    columnButton.type = 'button';
    columnButton.className = 'board-column';
    columnButton.disabled = !canMove || isColumnFull;
    columnButton.setAttribute('aria-label', `Column ${column + 1}${isColumnFull ? ' (full)' : ''}`);
    columnButton.addEventListener('click', () => onColumnClick(column));

    for (let row = 0; row < rowCount; row++) {
      const cellElement = document.createElement('div');
      cellElement.className = 'cell';

      const discColor = board[row][column];
      if (discColor) {
        const discElement = document.createElement('div');
        discElement.className = `disc disc-${discColor.toLowerCase()}`;

        if (winningCellKeys.has(cellKey(row, column))) {
          discElement.classList.add('winning');
        }
        const isLastMove = lastMove && lastMove.row === row && lastMove.column === column;
        if (isLastMove) {
          discElement.classList.add('last-move');
          if (shouldAnimateLastMove) {
            discElement.style.setProperty('--fall-rows', String(row + 1));
            discElement.classList.add('falling');
          }
        }
        cellElement.append(discElement);
      }
      columnButton.append(cellElement);
    }
    boardElement.append(columnButton);
  }
}

export function resetBoardAnimation() {
  lastAnimatedMoveKey = null;
}

function cellKey(row, column) {
  return `${row}:${column}`;
}
