import type {
  AnalyzedGameDetail,
  AnalyzedMove,
  CriticalMomentRef,
  GamePhase,
  GamePhaseStats,
  OpeningStat,
  PhaseBreakdown,
  SessionStats,
} from '../../shared/types.js';

function emptyPhaseBreakdown(): PhaseBreakdown {
  return { moves: 0, accuracy: null, inaccuracies: 0, mistakes: 0, blunders: 0 };
}

export function computeGamePhaseStats(playerMoves: AnalyzedMove[]): GamePhaseStats {
  const buckets: Record<GamePhase, AnalyzedMove[]> = {
    opening: [],
    middlegame: [],
    endgame: [],
  };

  for (const m of playerMoves) {
    buckets[m.phase].push(m);
  }

  const build = (list: AnalyzedMove[]): PhaseBreakdown => {
    if (list.length === 0) return emptyPhaseBreakdown();
    const accSum = list.reduce((acc, m) => acc + m.accuracy, 0);
    return {
      moves: list.length,
      accuracy: Math.round((accSum / list.length) * 10) / 10,
      inaccuracies: list.filter((m) => m.classification === 'inaccuracy').length,
      mistakes: list.filter((m) => m.classification === 'mistake').length,
      blunders: list.filter((m) => m.classification === 'blunder').length,
    };
  };

  return {
    opening: build(buckets.opening),
    middlegame: build(buckets.middlegame),
    endgame: build(buckets.endgame),
  };
}

export function computeSessionStats(games: AnalyzedGameDetail[]): SessionStats {
  const totalGames = games.length;
  if (totalGames === 0) {
    return {
      totalGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      avgElo: 0,
      avgAccuracy: 0,
      avgBlundersPerGame: 0,
      avgMistakesPerGame: 0,
      avgInaccuraciesPerGame: 0,
      totalMissedWins: 0,
      colorStats: {
        white: { games: 0, wins: 0, draws: 0, losses: 0, avgAccuracy: null },
        black: { games: 0, wins: 0, draws: 0, losses: 0, avgAccuracy: null },
      },
      phaseStats: {
        opening: emptyPhaseBreakdown(),
        middlegame: emptyPhaseBreakdown(),
        endgame: emptyPhaseBreakdown(),
      },
      timeStats: {
        avgTimePerMove: null,
        zeitnotErrors: 0,
        impulsiveBlunders: 0,
        timeoutLosses: 0,
        errorsInOpening: 0,
        errorsInMiddlegame: 0,
        errorsInEndgame: 0,
      },
      openings: [],
      criticalMoments: [],
    };
  }

  let wins = 0;
  let draws = 0;
  let losses = 0;
  let eloSum = 0;
  let accSum = 0;
  let blundersSum = 0;
  let mistakesSum = 0;
  let inaccuraciesSum = 0;
  let missedWinsSum = 0;
  let timeoutLosses = 0;

  const allPlayerMoves: AnalyzedMove[] = [];
  const whiteGames: AnalyzedGameDetail[] = [];
  const blackGames: AnalyzedGameDetail[] = [];
  const openingMap = new Map<
    string,
    {
      eco: string;
      games: AnalyzedGameDetail[];
    }
  >();

  const momentCandidates: CriticalMomentRef[] = [];

  for (const g of games) {
    if (g.playerOutcome === 'win') wins++;
    else if (g.playerOutcome === 'draw') draws++;
    else {
      losses++;
      if (/on time/i.test(g.termination)) {
        timeoutLosses++;
      }
    }

    eloSum += g.playerElo;
    accSum += g.playerAccuracy;
    blundersSum += g.blunders;
    mistakesSum += g.mistakes;
    inaccuraciesSum += g.inaccuracies;
    missedWinsSum += g.missedWins;

    if (g.playerColor === 'w') whiteGames.push(g);
    else blackGames.push(g);

    const existingOpening = openingMap.get(g.openingName);
    if (existingOpening) {
      existingOpening.games.push(g);
    } else {
      openingMap.set(g.openingName, { eco: g.eco, games: [g] });
    }

    const gameDate = new Date(g.endTime * 1000).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
    });

    for (const m of g.moves) {
      if (!m.isPlayerMove) continue;
      allPlayerMoves.push(m);

      if (
        m.classification === 'blunder' ||
        m.classification === 'mistake' ||
        m.isMissedWin
      ) {
        momentCandidates.push({
          gameId: g.id,
          opponentUsername: g.opponentUsername,
          gameDate,
          playerColor: g.playerColor,
          openingName: g.openingName,
          ply: m.ply,
          moveNumber: m.moveNumber,
          phase: m.phase,
          playedSan: m.san,
          bestSan: m.bestMoveSan,
          pvSan: m.pvSan,
          classification: m.classification,
          isMissedWin: m.isMissedWin,
          evalBeforeCp: m.evalBeforeCp,
          evalAfterCp: m.evalAfterCp,
          mateBefore: m.mateBefore,
          mateAfter: m.mateAfter,
          winPctLoss: m.winPctLoss,
          clockSeconds: m.clockSeconds,
          timeSpentSeconds: m.timeSpentSeconds,
          isZeitnot: m.isZeitnot,
          isImpulsiveBlunder: m.isImpulsiveBlunder,
          fenBefore: m.fenBefore,
        });
      }
    }
  }

  const summarizeColor = (list: AnalyzedGameDetail[]) => {
    if (list.length === 0) {
      return { games: 0, wins: 0, draws: 0, losses: 0, avgAccuracy: null };
    }
    const w = list.filter((g) => g.playerOutcome === 'win').length;
    const d = list.filter((g) => g.playerOutcome === 'draw').length;
    const l = list.filter((g) => g.playerOutcome === 'loss').length;
    const a =
      Math.round((list.reduce((s, g) => s + g.playerAccuracy, 0) / list.length) * 10) / 10;
    return { games: list.length, wins: w, draws: d, losses: l, avgAccuracy: a };
  };

  const phaseStats = computeGamePhaseStats(allPlayerMoves);

  const timedMoves = allPlayerMoves.filter((m) => m.timeSpentSeconds !== null);
  const avgTimePerMove =
    timedMoves.length > 0
      ? Math.round(
          (timedMoves.reduce((s, m) => s + (m.timeSpentSeconds ?? 0), 0) / timedMoves.length) *
            10
        ) / 10
      : null;

  const zeitnotErrors = allPlayerMoves.filter(
    (m) => m.isZeitnot && (m.classification === 'mistake' || m.classification === 'blunder')
  ).length;

  const impulsiveBlunders = allPlayerMoves.filter((m) => m.isImpulsiveBlunder).length;

  const countPhaseErrors = (phase: GamePhase) =>
    allPlayerMoves.filter(
      (m) =>
        m.phase === phase &&
        (m.classification === 'mistake' || m.classification === 'blunder')
    ).length;

  const openings: OpeningStat[] = Array.from(openingMap.entries())
    .map(([openingName, { eco, games: list }]) => {
      const openingPhaseMoves = list.flatMap((g) =>
        g.moves.filter((m) => m.isPlayerMove && m.phase === 'opening')
      );
      const openingPhaseAccuracy =
        openingPhaseMoves.length > 0
          ? Math.round(
              (openingPhaseMoves.reduce((s, m) => s + m.accuracy, 0) /
                openingPhaseMoves.length) *
                10
            ) / 10
          : null;

      return {
        openingName,
        eco,
        games: list.length,
        wins: list.filter((g) => g.playerOutcome === 'win').length,
        draws: list.filter((g) => g.playerOutcome === 'draw').length,
        losses: list.filter((g) => g.playerOutcome === 'loss').length,
        avgAccuracy:
          Math.round(
            (list.reduce((s, g) => s + g.playerAccuracy, 0) / list.length) * 10
          ) / 10,
        blundersPerGame:
          Math.round((list.reduce((s, g) => s + g.blunders, 0) / list.length) * 100) / 100,
        openingPhaseAccuracy,
      };
    })
    .sort((a, b) => b.games - a.games || a.avgAccuracy - b.avgAccuracy);

  momentCandidates.sort((a, b) => {
    const scoreA = a.winPctLoss + (a.isMissedWin ? 10 : 0);
    const scoreB = b.winPctLoss + (b.isMissedWin ? 10 : 0);
    return scoreB - scoreA;
  });

  return {
    totalGames,
    wins,
    draws,
    losses,
    winRate: Math.round((wins / totalGames) * 1000) / 10,
    avgElo: Math.round(eloSum / totalGames),
    avgAccuracy: Math.round((accSum / totalGames) * 10) / 10,
    avgBlundersPerGame: Math.round((blundersSum / totalGames) * 100) / 100,
    avgMistakesPerGame: Math.round((mistakesSum / totalGames) * 100) / 100,
    avgInaccuraciesPerGame: Math.round((inaccuraciesSum / totalGames) * 100) / 100,
    totalMissedWins: missedWinsSum,
    colorStats: {
      white: summarizeColor(whiteGames),
      black: summarizeColor(blackGames),
    },
    phaseStats,
    timeStats: {
      avgTimePerMove,
      zeitnotErrors,
      impulsiveBlunders,
      timeoutLosses,
      errorsInOpening: countPhaseErrors('opening'),
      errorsInMiddlegame: countPhaseErrors('middlegame'),
      errorsInEndgame: countPhaseErrors('endgame'),
    },
    openings,
    criticalMoments: momentCandidates.slice(0, 16),
  };
}
