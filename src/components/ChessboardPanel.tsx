import { useState } from 'react';
import { Chessboard } from 'react-chessboard';
import type { Arrow, PieceDropHandlerArgs, SquareHandlerArgs } from 'react-chessboard';

interface ChessboardPanelProps {
  boardId: string;
  fen: string;
  orientation: 'white' | 'black';
  arrows?: Arrow[];
  highlightSquares?: Record<string, React.CSSProperties>;
  interactive?: boolean;
  onMoveAttempt?: (from: string, to: string) => boolean;
}

export function ChessboardPanel({
  boardId,
  fen,
  orientation,
  arrows = [],
  highlightSquares = {},
  interactive = false,
  onMoveAttempt,
}: ChessboardPanelProps) {
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);

  const mergedSquareStyles: Record<string, React.CSSProperties> = {
    ...highlightSquares,
    ...(selectedSquare
      ? {
          [selectedSquare]: {
            ...(highlightSquares[selectedSquare] ?? {}),
            boxShadow: 'inset 0 0 0 3px #81B64C',
          },
        }
      : {}),
  };

  const handlePieceDrop = ({ sourceSquare, targetSquare }: PieceDropHandlerArgs): boolean => {
    setSelectedSquare(null);
    if (!interactive || !onMoveAttempt || !targetSquare) return false;
    return onMoveAttempt(sourceSquare, targetSquare);
  };

  const handleSquareClick = ({ piece, square }: SquareHandlerArgs) => {
    if (!interactive || !onMoveAttempt) return;
    if (selectedSquare && selectedSquare !== square) {
      const moved = onMoveAttempt(selectedSquare, square);
      if (moved) {
        setSelectedSquare(null);
        return;
      }
    }
    if (piece) {
      setSelectedSquare((prev) => (prev === square ? null : square));
    } else {
      setSelectedSquare(null);
    }
  };

  return (
    <div style={{ width: '100%', aspectRatio: '1 / 1' }}>
      <Chessboard
        options={{
          id: boardId,
          position: fen,
          boardOrientation: orientation,
          arrows,
          squareStyles: mergedSquareStyles,
          allowDragging: interactive,
          onPieceDrop: handlePieceDrop,
          onSquareClick: handleSquareClick,
          lightSquareStyle: { backgroundColor: '#EBECD0' },
          darkSquareStyle: { backgroundColor: '#739552' },
          boardStyle: {
            borderRadius: '6px',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.42)',
          },
          animationDurationInMs: 180,
          showNotation: true,
        }}
      />
    </div>
  );
}
