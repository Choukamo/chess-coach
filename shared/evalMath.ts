import { Chess } from 'chess.js';
import type { AnalyzedMove, MoveClassification } from './types.js';

export interface PositionEval {
  /** Centipawns from White's perspective */
  evalCp: number;
  /** Mate in N moves from White's perspective (positive = White mates) */
  mate: number | null;
  bestMoveUci: string;
  pvUci: string[];
  secondBestEvalCp: number | null;
  secondBestMate: number | null;
}

export function cpToWinPct(cp: number, mate: number | null): number {
  if (mate !== null) {
    return mate > 0 ? 100 : 0;
  }
  const clamped = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function winPctForColor(
  whiteEvalCp: number,
  whiteMate: number | null,
  color: 'w' | 'b'
): number {
  const whitePct = cpToWinPct(whiteEvalCp, whiteMate);
  return color === 'w' ? whitePct : 100 - whitePct;
}

export function moveAccuracyFromLoss(winPctLoss: number): number {
  const loss = Math.max(0, winPctLoss);
  const raw = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.round(Math.max(0, Math.min(100, raw)) * 10) / 10;
}

export function classifyMove(params: {
  ply: number;
  playedUci: string;
  bestMoveUci: string;
  winPctBefore: number;
  winPctAfter: number;
  winPctLoss: number;
}): { classification: MoveClassification; isMissedWin: boolean } {
  const { ply, playedUci, bestMoveUci, winPctBefore, winPctAfter, winPctLoss } = params;
  const isMissedWin = winPctBefore >= 75 && winPctAfter < 55;

  if (ply <= 6 && winPctLoss <= 5) {
    return { classification: 'book', isMissedWin: false };
  }
  if (playedUci === bestMoveUci || winPctLoss <= 2) {
    return { classification: 'best', isMissedWin: false };
  }
  if (winPctLoss <= 5) {
    return { classification: 'good', isMissedWin };
  }
  if (winPctLoss <= 10) {
    return { classification: 'inaccuracy', isMissedWin };
  }
  if (winPctLoss <= 20) {
    return { classification: 'mistake', isMissedWin };
  }
  return { classification: 'blunder', isMissedWin };
}

export function pvUciToSan(fen: string, pvUci: string[], maxMoves = 6): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pvUci.slice(0, maxMoves)) {
    if (uci.length < 4) break;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    try {
      const m = chess.move({ from, to, promotion });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

export function uciMoveToSan(fen: string, uci: string): string {
  if (!uci || uci.length < 4) return uci;
  const chess = new Chess(fen);
  try {
    const m = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    return m ? m.san : uci;
  } catch {
    return uci;
  }
}

export function scoreMovesFromEvals(params: {
  moves: Array<{
    ply: number;
    moveNumber: number;
    color: 'w' | 'b';
    san: string;
    uci: string;
    from: string;
    to: string;
    fenBefore: string;
    fenAfter: string;
    phase: AnalyzedMove['phase'];
    clockSeconds: number | null;
    timeSpentSeconds: number | null;
  }>;
  posEvals: PositionEval[];
  playerColor: 'w' | 'b';
  baseSeconds: number;
}): AnalyzedMove[] {
  const { moves, posEvals, playerColor, baseSeconds } = params;
  const isDailyOrLong = baseSeconds >= 3600;
  const zeitnotThreshold =
    baseSeconds > 0 ? Math.min(90, Math.max(20, baseSeconds * 0.15)) : 30;
  const impulsiveThreshold =
    baseSeconds > 0 ? Math.min(8, Math.max(2.5, baseSeconds * 0.01)) : 2.5;

  return moves.map((m, i) => {
    const before = posEvals[i];
    const after = posEvals[i + 1];

    const winPctBefore = winPctForColor(before.evalCp, before.mate, m.color);
    const winPctAfter = winPctForColor(after.evalCp, after.mate, m.color);
    const winPctLoss = Math.max(0, Math.round((winPctBefore - winPctAfter) * 10) / 10);
    const accuracy = m.uci === before.bestMoveUci ? 100 : moveAccuracyFromLoss(winPctLoss);

    const { classification, isMissedWin } = classifyMove({
      ply: m.ply,
      playedUci: m.uci,
      bestMoveUci: before.bestMoveUci,
      winPctBefore,
      winPctAfter,
      winPctLoss,
    });

    const isZeitnot =
      !isDailyOrLong &&
      m.clockSeconds !== null &&
      baseSeconds > 0 &&
      m.clockSeconds < zeitnotThreshold;
    const isImpulsiveBlunder =
      !isDailyOrLong &&
      (classification === 'mistake' || classification === 'blunder') &&
      !isZeitnot &&
      m.timeSpentSeconds !== null &&
      m.timeSpentSeconds < impulsiveThreshold;

    const bestMoveSan = uciMoveToSan(m.fenBefore, before.bestMoveUci);
    const pvSan = pvUciToSan(m.fenBefore, before.pvUci, 6);

    return {
      ply: m.ply,
      moveNumber: m.moveNumber,
      color: m.color,
      san: m.san,
      uci: m.uci,
      from: m.from,
      to: m.to,
      fenBefore: m.fenBefore,
      fenAfter: m.fenAfter,
      phase: m.phase,
      evalBeforeCp: before.evalCp,
      evalAfterCp: after.evalCp,
      mateBefore: before.mate,
      mateAfter: after.mate,
      winPctBefore: Math.round(winPctBefore * 10) / 10,
      winPctAfter: Math.round(winPctAfter * 10) / 10,
      winPctLoss,
      accuracy,
      bestMoveUci: before.bestMoveUci,
      bestMoveSan,
      pvUci: before.pvUci,
      pvSan,
      secondBestEvalCp: before.secondBestEvalCp,
      secondBestMate: before.secondBestMate,
      classification,
      isMissedWin,
      clockSeconds: m.clockSeconds,
      timeSpentSeconds: m.timeSpentSeconds,
      isZeitnot,
      isImpulsiveBlunder,
      isPlayerMove: m.color === playerColor,
    };
  });
}
