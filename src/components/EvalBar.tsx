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

  const bottomPct = orientation === 'white' ? whitePct : 100 - whitePct;
  const bottomIsWhite = orientation === 'white';
  const labelAtBottom =
    (orientation === 'white' && whiteWinning) ||
    (orientation === 'black' && !whiteWinning);

  return (
    <div
      className="eval-bar-wrap"
      title={`Évaluation : ${label}`}
      style={{
        background: bottomIsWhite ? '#403D39' : '#FFFFFF',
      }}
    >
      <div
        className="eval-bar-white"
        style={{
          height: `${bottomPct}%`,
          background: bottomIsWhite ? '#FFFFFF' : '#403D39',
        }}
      />
      <span
        className={`eval-bar-label ${labelAtBottom ? 'bottom' : 'top'}`}
        style={{
          color: whiteWinning ? '#262421' : '#F4F3F1',
        }}
      >
        {label}
      </span>
    </div>
  );
}
