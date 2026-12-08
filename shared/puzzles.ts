import { winPctForColor } from './evalMath.js';
import type { AnalyzedGameSummary, AnalyzedMove, PuzzleItem, PuzzleTheme } from './types.js';

export function deterministicHash16(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function inferPuzzleTheme(move: AnalyzedMove): PuzzleTheme {
  if (move.mateBefore !== null) {
    const playerMates =
      (move.color === 'w' && move.mateBefore > 0) ||
      (move.color === 'b' && move.mateBefore < 0);
    if (playerMates) {
      return 'mat_manque';
    }
  }
  if (move.isMissedWin) {
    return 'gain_manque';
  }
  if (move.phase === 'endgame') {
    return 'finale';
  }
  if (move.phase === 'opening') {
    return 'ouverture';
  }
  if (move.winPctLoss >= 30) {
    return 'piece_en_prise';
  }
  return 'tactique';
}

export function extractPuzzlesFromGame(
  game: AnalyzedGameSummary,
  moves: AnalyzedMove[]
): Omit<PuzzleItem, 'status' | 'attempts' | 'solvedCount' | 'lastAttemptAt'>[] {
  const candidates: Array<{ move: AnalyzedMove; gap: number }> = [];

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (!m.isPlayerMove) continue;
    if (m.ply < 6) continue;
    if (!m.bestMoveUci || m.bestMoveUci.length < 4) continue;
    if (m.uci === m.bestMoveUci) continue;
    if (m.winPctLoss < 15 && !m.isMissedWin) continue;

    let gap = 15;
    if (m.secondBestEvalCp !== null || m.secondBestMate !== null) {
      const secondWinPct = winPctForColor(
        m.secondBestEvalCp ?? 0,
        m.secondBestMate,
        m.color
      );
      gap = Math.max(0, m.winPctBefore - secondWinPct);
      const isUniqueMate =
        m.mateBefore !== null &&
        ((m.color === 'w' && m.mateBefore > 0) || (m.color === 'b' && m.mateBefore < 0)) &&
        m.secondBestMate === null;
      if (!isUniqueMate && gap < 8) {
        continue;
      }
    }

    candidates.push({ move: m, gap });
  }

  candidates.sort((a, b) => b.move.winPctLoss - a.move.winPctLoss || b.gap - a.gap);

  const selected = candidates.slice(0, 4);
  const gameDate = new Date(game.endTime * 1000).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return selected.map(({ move }) => {
    const prevMove = move.ply >= 2 ? moves[move.ply - 2] : null;
    const id = deterministicHash16(`${game.id}:${move.ply}`);

    return {
      id,
      gameId: game.id,
      ply: move.ply,
      moveNumber: move.moveNumber,
      playerColor: move.color,
      fen: move.fenBefore,
      lastMoveFrom: prevMove ? prevMove.from : null,
      lastMoveTo: prevMove ? prevMove.to : null,
      playedMoveUci: move.uci,
      playedMoveSan: move.san,
      bestMoveUci: move.bestMoveUci,
      bestMoveSan: move.bestMoveSan,
      pvUci: move.pvUci,
      pvSan: move.pvSan,
      evalBeforeCp: move.evalBeforeCp,
      evalAfterCp: move.evalAfterCp,
      winPctLoss: move.winPctLoss,
      phase: move.phase,
      theme: inferPuzzleTheme(move),
      openingName: game.openingName,
      opponentUsername: game.opponentUsername,
      gameDate,
      explanation: null,
    };
  });
}
