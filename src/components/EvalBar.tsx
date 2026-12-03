import { evalToBarWhitePct, formatEval } from '../utils/chessFormat';

interface EvalBarProps {
  evalCp: number;
  mate: number | null;
  orientation: 'white' | 'black';
}

export function EvalBar({ evalCp, mate, orientation }: EvalBarProps) {
  const whitePct = evalToBarWhitePct(evalCp, mate);
  const label = formatEval(evalCp, mate);
  const whiteWinning = mate !== null ? mate > 0 : evalCp >= 0;

  // When flipped to Black's perspective, invert visual bar fill so bottom matches player side
  const bottomPct = orientation === 'white' ? whitePct : 100 - whitePct;
  const bottomIsWhite = orientation === 'white';
  const labelAtBottom =
    (orientation === 'white' && whiteWinning) ||
    (orientation === 'black' && !whiteWinning);

  return (
    <div
      className="eval-bar-wrap"
      title={`Évaluation Stockfish : ${label}`}
      style={{
        background: bottomIsWhite ? '#272522' : '#f8f5ee',
      }}
    >
      <div
        className="eval-bar-white"
        style={{
          height: `${bottomPct}%`,
          background: bottomIsWhite ? '#f8f5ee' : '#272522',
        }}
      />
      <span
        className={`eval-bar-label ${labelAtBottom ? 'bottom' : 'top'}`}
        style={{
          color: whiteWinning ? '#1B1917' : '#F8F5EE',
        }}
      >
        {label}
      </span>
    </div>
  );
}
