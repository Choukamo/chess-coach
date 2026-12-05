import crypto from 'node:crypto';
import type {
  AnalysisFilters,
  AnalysisJobState,
  AnalyzedGameDetail,
} from '../../shared/types.js';
import {
  getCachedGameByUrl,
  getPreviousSessionsForUser,
  saveAnalyzedGame,
  saveSession,
  upsertPuzzles,
} from '../db/database.js';
import { fetchFilteredGames, parseTimeControl } from './chesscom.js';
import { generateSessionReport, resolveGeminiConfig } from './gemini.js';
import { parsePgnGame } from './pgnParser.js';
import { extractPuzzlesFromGame } from './puzzles.js';
import {
  computeGamePhaseStats,
  computeSessionComparison,
  computeSessionStats,
} from './stats.js';
import { analyzeMovesWithStockfish } from './stockfish.js';

type JobListener = (state: AnalysisJobState) => void;

const jobs = new Map<string, AnalysisJobState>();
const jobListeners = new Map<string, Set<JobListener>>();

export function getAnalysisJob(jobId: string): AnalysisJobState | null {
  return jobs.get(jobId) ?? null;
}

export function subscribeToAnalysisJob(jobId: string, listener: JobListener): () => void {
  let set = jobListeners.get(jobId);
  if (!set) {
    set = new Set();
    jobListeners.set(jobId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

function updateJob(jobId: string, patch: Partial<AnalysisJobState>): void {
  const prev = jobs.get(jobId);
  if (!prev) return;
  const next: AnalysisJobState = { ...prev, ...patch };
  jobs.set(jobId, next);
  const listeners = jobListeners.get(jobId);
  if (listeners) {
    for (const fn of listeners) {
      fn(next);
    }
  }
}

export function startAnalysisJob(filters: AnalysisFilters): AnalysisJobState {
  const jobId = crypto.randomUUID();
  const initialState: AnalysisJobState = {
    jobId,
    username: filters.username.trim(),
    status: 'fetching',
    message: `Récupération des parties Chess.com de ${filters.username.trim()}...`,
    totalGames: filters.count,
    completedGames: 0,
    cachedHits: 0,
  };

  jobs.set(jobId, initialState);

  void runAnalysisPipeline(jobId, filters);
  return initialState;
}

async function runAnalysisPipeline(jobId: string, filters: AnalysisFilters): Promise<void> {
  try {
    const cleanUsername = filters.username.trim();
    const filteredGames = await fetchFilteredGames(cleanUsername, filters);

    if (filteredGames.length === 0) {
      updateJob(jobId, {
        status: 'error',
        error:
          'Aucune partie trouvée avec ces filtres sur Chess.com. Essayez d’élargir la cadence ou le résultat.',
        message: 'Aucune partie correspondante trouvée.',
      });
      return;
    }

    updateJob(jobId, {
      status: 'analyzing',
      totalGames: filteredGames.length,
      completedGames: 0,
      message: `${filteredGames.length} parties récupérées. Lancement de l'analyse Stockfish (profondeur ${filters.depth})...`,
    });

    const analyzedGames: AnalyzedGameDetail[] = [];
    let cachedHits = 0;

    for (let i = 0; i < filteredGames.length; i++) {
      const item = filteredGames[i];
      const opponent =
        item.playerColor === 'w' ? item.raw.black.username : item.raw.white.username;

      updateJob(jobId, {
        currentGameLabel: `Partie ${i + 1}/${filteredGames.length} vs ${opponent}`,
        message: `Analyse Stockfish : partie ${i + 1}/${filteredGames.length} contre ${opponent}...`,
      });

      const cached = getCachedGameByUrl(item.raw.url, cleanUsername, filters.depth);
      if (cached) {
        cachedHits++;
        analyzedGames.push(cached);
        // Ensure puzzles exist for cached games too
        const puzzles = extractPuzzlesFromGame(cached, cached.moves);
        if (puzzles.length > 0) upsertPuzzles(puzzles);

        updateJob(jobId, {
          completedGames: i + 1,
          cachedHits,
          message: `Partie ${i + 1}/${filteredGames.length} récupérée depuis le cache local (${cachedHits} en cache).`,
        });
        continue;
      }

      const pgnText = item.raw.pgn ?? '';
      const parsed = parsePgnGame(pgnText, item.baseSeconds, item.incrementSeconds);
      if (parsed.moves.length === 0) {
        continue;
      }

      const analyzedMoves = await analyzeMovesWithStockfish({
        moves: parsed.moves,
        playerColor: item.playerColor,
        baseSeconds: item.baseSeconds,
        depth: filters.depth,
      });

      const playerMoves = analyzedMoves.filter((m) => m.isPlayerMove);
      const playerAccuracy =
        playerMoves.length > 0
          ? Math.round(
              (playerMoves.reduce((s, m) => s + m.accuracy, 0) / playerMoves.length) * 10
            ) / 10
          : 100;

      const blunders = playerMoves.filter((m) => m.classification === 'blunder').length;
      const mistakes = playerMoves.filter((m) => m.classification === 'mistake').length;
      const inaccuracies = playerMoves.filter((m) => m.classification === 'inaccuracy').length;
      const missedWins = playerMoves.filter((m) => m.isMissedWin).length;
      const zeitnotBlunders = playerMoves.filter(
        (m) => m.isZeitnot && (m.classification === 'blunder' || m.classification === 'mistake')
      ).length;
      const impulsiveBlunders = playerMoves.filter((m) => m.isImpulsiveBlunder).length;

      const timed = playerMoves.filter((m) => m.timeSpentSeconds !== null);
      const avgTimeSpent =
        timed.length > 0
          ? Math.round(
              (timed.reduce((s, m) => s + (m.timeSpentSeconds ?? 0), 0) / timed.length) * 10
            ) / 10
          : null;

      const gameId = crypto.createHash('sha1').update(item.raw.url).digest('hex').slice(0, 16);
      const chessComAccuracy =
        item.playerColor === 'w'
          ? item.raw.accuracies?.white ?? null
          : item.raw.accuracies?.black ?? null;

      const tcParsed = parseTimeControl(item.raw.time_control);

      const gameDetail: AnalyzedGameDetail = {
        id: gameId,
        url: item.raw.url,
        endTime: item.raw.end_time,
        timeControl: tcParsed.label,
        timeClass: item.raw.time_class,
        baseSeconds: item.baseSeconds,
        incrementSeconds: item.incrementSeconds,
        rated: item.raw.rated,
        eco: item.ecoCode,
        openingName: item.openingName,
        whiteUsername: item.raw.white.username,
        blackUsername: item.raw.black.username,
        whiteElo: item.raw.white.rating,
        blackElo: item.raw.black.rating,
        playerColor: item.playerColor,
        playerElo: item.playerColor === 'w' ? item.raw.white.rating : item.raw.black.rating,
        opponentUsername: opponent,
        opponentElo: item.playerColor === 'w' ? item.raw.black.rating : item.raw.white.rating,
        playerOutcome: item.playerOutcome,
        resultText: parsed.resultText,
        termination: parsed.termination,
        totalPlies: analyzedMoves.length,
        playerAccuracy,
        chessComAccuracy,
        blunders,
        mistakes,
        inaccuracies,
        missedWins,
        avgTimeSpent,
        zeitnotBlunders,
        impulsiveBlunders,
        analysisDepth: filters.depth,
        phaseStats: computeGamePhaseStats(playerMoves),
        analyzedAt: Date.now(),
        fromCache: false,
        pgn: pgnText,
        moves: analyzedMoves,
        explanations: {},
      };

      saveAnalyzedGame(gameDetail);
      const puzzles = extractPuzzlesFromGame(gameDetail, analyzedMoves);
      if (puzzles.length > 0) {
        upsertPuzzles(puzzles);
      }

      analyzedGames.push(gameDetail);
      updateJob(jobId, {
        completedGames: i + 1,
        cachedHits,
        message: `Partie ${i + 1}/${filteredGames.length} analysée (précision ${playerAccuracy}%, ${blunders} gaffe${blunders > 1 ? 's' : ''}).`,
      });
    }

    if (analyzedGames.length === 0) {
      updateJob(jobId, {
        status: 'error',
        error: 'Les parties récupérées ne contenaient aucun coup exploitable.',
        message: 'Échec : aucun coup analysable.',
      });
      return;
    }

    const stats = computeSessionStats(analyzedGames);
    const sessionId = crypto.randomUUID();
    const shouldCallGemini = filters.generateAiReport !== false;
    const geminiCfg = resolveGeminiConfig();

    let report = null;
    let modelUsed: string | null = null;
    let sessionStatus: 'completed' | 'partial_no_ai' = 'completed';
    let errorMessage: string | null = null;

    if (shouldCallGemini && geminiCfg.apiKey) {
      updateJob(jobId, {
        status: 'ai_coaching',
        message: `Rédaction du bilan de coaching personnalisé par Gemini (${geminiCfg.model})...`,
      });

      try {
        const previousSessions = getPreviousSessionsForUser(cleanUsername, { limit: 3 });
        const comparison = previousSessions[0]
          ? computeSessionComparison(
              { stats, avgElo: stats.avgElo, gameIds: analyzedGames.map((g) => g.id) },
              previousSessions[0]
            )
          : null;
        const res = await generateSessionReport({
          username: cleanUsername,
          stats,
          games: analyzedGames,
          previousSessions,
          comparison,
        });
        report = res.report;
        modelUsed = res.modelUsed;
      } catch (err) {
        sessionStatus = 'partial_no_ai';
        errorMessage =
          err instanceof Error
            ? err.message
            : 'Erreur lors de la génération du bilan Gemini.';
      }
    } else if (shouldCallGemini) {
      sessionStatus = 'partial_no_ai';
      errorMessage =
        'Analyse Stockfish terminée, mais aucune clé API Gemini n’est configurée. Ajoutez votre clé dans Réglages pour générer le bilan IA.';
    } else {
      sessionStatus = 'partial_no_ai';
    }

    saveSession({
      id: sessionId,
      username: cleanUsername,
      createdAt: Date.now(),
      filters,
      gameIds: analyzedGames.map((g) => g.id),
      depth: filters.depth,
      avgElo: stats.avgElo,
      stats,
      report,
      geminiModel: modelUsed,
      status: sessionStatus,
      errorMessage,
    });

    updateJob(jobId, {
      status: 'done',
      sessionId,
      completedGames: analyzedGames.length,
      cachedHits,
      message:
        sessionStatus === 'completed'
          ? 'Analyse Stockfish et bilan Coach IA terminés !'
          : 'Analyse Stockfish terminée (bilan IA en attente de clé Gemini).',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur inattendue lors de l’analyse.';
    updateJob(jobId, {
      status: 'error',
      error: message,
      message,
    });
  }
}
