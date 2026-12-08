import { parsePgnGame } from '../../shared/pgnParser';
import { deterministicHash16, extractPuzzlesFromGame } from '../../shared/puzzles';
import {
  computeGamePhaseStats,
  computeSessionComparison,
  computeSessionStats,
} from '../../shared/stats';
import type { AnalysisFilters, AnalysisJobState, AnalyzedGameDetail } from '../../shared/types';
import { fetchBrowserFilteredGames, parseTimeControl } from './chesscom';
import { generateBrowserSessionReport } from './geminiClient';
import { analyzeMovesInBrowser } from './stockfishWorker';
import {
  getBrowserApiKey,
  getBrowserPrefs,
  getCachedBrowserGameByUrl,
  getPreviousBrowserSessions,
  saveBrowserGame,
  saveBrowserSession,
  upsertBrowserPuzzles,
} from './storage';

type JobListener = (state: AnalysisJobState) => void;

const jobs = new Map<string, AnalysisJobState>();
const jobListeners = new Map<string, Set<JobListener>>();

export function isBrowserJob(jobId: string): boolean {
  return jobId.startsWith('browser:');
}

export function getBrowserAnalysisJob(jobId: string): AnalysisJobState | null {
  return jobs.get(jobId) ?? null;
}

export function subscribeToBrowserJob(
  jobId: string,
  onUpdate: JobListener,
  onError?: (err: Error) => void
): () => void {
  const current = jobs.get(jobId);
  if (current) {
    // Emit initial state on next microtask cleanly
    queueMicrotask(() => onUpdate(current));
    if (current.status === 'done' || current.status === 'error') {
      return () => {};
    }
  } else {
    onError?.(new Error('Job d’analyse introuvable.'));
    return () => {};
  }

  let set = jobListeners.get(jobId);
  if (!set) {
    set = new Set();
    jobListeners.set(jobId, set);
  }
  set.add(onUpdate);
  return () => {
    set?.delete(onUpdate);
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

export function startBrowserAnalysisJob(filters: AnalysisFilters): AnalysisJobState {
  const jobId = `browser:${crypto.randomUUID()}`;
  const cleanUser = filters.username.trim();
  const initialState: AnalysisJobState = {
    jobId,
    username: cleanUser,
    status: 'fetching',
    message: `Récupération des parties Chess.com de ${cleanUser}...`,
    totalGames: filters.count,
    completedGames: 0,
    cachedHits: 0,
  };

  jobs.set(jobId, initialState);
  void runBrowserAnalysisPipeline(jobId, filters);
  return initialState;
}

async function runBrowserAnalysisPipeline(
  jobId: string,
  filters: AnalysisFilters
): Promise<void> {
  try {
    const cleanUsername = filters.username.trim();
    const filteredGames = await fetchBrowserFilteredGames(cleanUsername, filters);

    if (filteredGames.length === 0) {
      updateJob(jobId, {
        status: 'error',
        error:
          'Aucune partie trouvée avec ces filtres sur Chess.com. Essaie d’élargir la cadence ou le résultat.',
        message: 'Aucune partie correspondante trouvée.',
      });
      return;
    }

    updateJob(jobId, {
      status: 'analyzing',
      totalGames: filteredGames.length,
      completedGames: 0,
      message: `${filteredGames.length} parties récupérées. Lancement de Stockfish WASM dans ton navigateur (profondeur ${filters.depth})...`,
    });

    const analyzedGames: AnalyzedGameDetail[] = [];
    let cachedHits = 0;

    for (let i = 0; i < filteredGames.length; i++) {
      const item = filteredGames[i];
      const opponent =
        item.playerColor === 'w' ? item.raw.black.username : item.raw.white.username;

      updateJob(jobId, {
        currentGameLabel: `Partie ${i + 1}/${filteredGames.length} vs ${opponent}`,
        message: `Analyse Stockfish (navigateur) : partie ${i + 1}/${filteredGames.length} contre ${opponent}...`,
      });

      const cached = await getCachedBrowserGameByUrl(
        item.raw.url,
        cleanUsername,
        filters.depth
      );
      if (cached) {
        cachedHits++;
        analyzedGames.push(cached);
        const puzzles = extractPuzzlesFromGame(cached, cached.moves);
        if (puzzles.length > 0) await upsertBrowserPuzzles(puzzles);

        updateJob(jobId, {
          completedGames: i + 1,
          cachedHits,
          message: `Partie ${i + 1}/${filteredGames.length} récupérée depuis le cache de ton navigateur (${cachedHits} en cache).`,
        });
        continue;
      }

      const pgnText = item.raw.pgn ?? '';
      const parsed = parsePgnGame(pgnText, item.baseSeconds, item.incrementSeconds);
      if (parsed.moves.length === 0) {
        continue;
      }

      const analyzedMoves = await analyzeMovesInBrowser({
        moves: parsed.moves,
        playerColor: item.playerColor,
        baseSeconds: item.baseSeconds,
        depth: filters.depth,
        onProgress: (done, total) => {
          if (done === total || done % 10 === 0) {
            updateJob(jobId, {
              message: `Analyse Stockfish : partie ${i + 1}/${filteredGames.length} contre ${opponent} (${done}/${total} positions)...`,
            });
          }
        },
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

      const gameId = deterministicHash16(item.raw.url);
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

      await saveBrowserGame(cleanUsername, gameDetail);
      const puzzles = extractPuzzlesFromGame(gameDetail, analyzedMoves);
      if (puzzles.length > 0) {
        await upsertBrowserPuzzles(puzzles);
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
    const browserApiKey = getBrowserApiKey();
    const prefs = getBrowserPrefs();

    let report = null;
    let modelUsed: string | null = null;
    let sessionStatus: 'completed' | 'partial_no_ai' = 'completed';
    let errorMessage: string | null = null;

    if (shouldCallGemini && browserApiKey) {
      updateJob(jobId, {
        status: 'ai_coaching',
        message: `Rédaction du bilan personnalisé par Gemini (${prefs.geminiModel})...`,
      });

      try {
        const previousSessions = await getPreviousBrowserSessions(cleanUsername, { limit: 3 });
        const comparison = previousSessions[0]
          ? computeSessionComparison(
              { stats, avgElo: stats.avgElo, gameIds: analyzedGames.map((g) => g.id) },
              previousSessions[0]
            )
          : null;
        const res = await generateBrowserSessionReport({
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
        'Analyse Stockfish terminée ! Ajoute ta propre clé Gemini dans Réglages si tu veux activer les explications IA (elle reste uniquement sur cet appareil).';
    } else {
      sessionStatus = 'partial_no_ai';
    }

    await saveBrowserSession({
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
          : 'Analyse Stockfish terminée (sans clé Gemini sur cet appareil).',
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erreur inattendue lors de l’analyse.';
    updateJob(jobId, {
      status: 'error',
      error: message,
      message,
    });
  }
}
