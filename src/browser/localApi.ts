import { buildCoachProfileContext } from '../../shared/geminiPrompts';
import { computeSessionComparison, computeSessionStats } from '../../shared/stats';
import type {
  AnalysisFilters,
  AnalysisJobState,
  AnalyzedGameDetail,
  AppSettings,
  ChatMessage,
  ChatScopeType,
  ChessComProfile,
  CoachingStyle,
  GeminiModelId,
  NotationStyle,
  ProgressionData,
  PuzzleItem,
  PuzzleStatus,
  SessionDetail,
  SessionSummary,
} from '../../shared/types';
import { fetchBrowserPlayerProfile } from './chesscom';
import {
  chatBrowserCoach,
  explainBrowserMove,
  explainBrowserPuzzle,
  generateBrowserSessionReport,
} from './geminiClient';
import { startBrowserAnalysisJob } from './localAnalyzer';
import {
  addBrowserChatMessage,
  buildBrowserAppSettings,
  clearBrowserChatMessages,
  deleteBrowserSession,
  getBrowserGameById,
  getBrowserMoveExplanations,
  getBrowserPrefs,
  getBrowserProgressionData,
  getBrowserPuzzleById,
  getBrowserSessionById,
  getBrowserSessionGameDetails,
  getLatestBrowserSessionReport,
  getPreviousBrowserSessions,
  listBrowserChatMessages,
  listBrowserPuzzles,
  listBrowserSessions,
  listRecentBrowserGames,
  recordBrowserPuzzleAttempt,
  saveBrowserMoveExplanation,
  saveBrowserPuzzleExplanation,
  updateBrowserSessionReport,
  updateBrowserSettings,
} from './storage';

export const localApi = {
  getSettings: async (): Promise<AppSettings> => buildBrowserAppSettings(),

  updateSettings: async (payload: {
    defaultUsername?: string;
    geminiModel?: GeminiModelId;
    coachingStyle?: CoachingStyle;
    notationStyle?: NotationStyle;
    defaultDepth?: number;
    geminiApiKey?: string;
    clearGeminiKey?: boolean;
  }): Promise<AppSettings> => updateBrowserSettings(payload),

  getChessComPlayer: async (username: string): Promise<ChessComProfile> =>
    fetchBrowserPlayerProfile(username),

  startAnalysis: async (filters: AnalysisFilters): Promise<AnalysisJobState> => {
    const prefs = getBrowserPrefs();
    if (!prefs.defaultUsername && filters.username.trim()) {
      updateBrowserSettings({ defaultUsername: filters.username.trim() });
    }
    return startBrowserAnalysisJob(filters);
  },

  listSessions: async (): Promise<SessionSummary[]> => listBrowserSessions(),

  getSession: async (id: string): Promise<SessionDetail> => {
    const session = await getBrowserSessionById(id);
    if (!session) throw new Error('Session introuvable.');
    return session;
  },

  regenerateSessionReport: async (id: string): Promise<SessionDetail> => {
    const session = await getBrowserSessionById(id);
    if (!session) throw new Error('Session introuvable.');
    const detailedGames = await getBrowserSessionGameDetails(id);
    const previousSessions = await getPreviousBrowserSessions(session.username, {
      excludeSessionId: session.id,
      beforeCreatedAt: session.createdAt,
      limit: 3,
    });
    const comparison = previousSessions[0]
      ? computeSessionComparison(
          {
            stats: session.stats,
            avgElo: session.avgElo,
            gameIds: session.games.map((g) => g.id),
          },
          previousSessions[0]
        )
      : null;

    const { report, modelUsed } = await generateBrowserSessionReport({
      username: session.username,
      stats: session.stats,
      games: detailedGames,
      previousSessions,
      comparison,
    });

    await updateBrowserSessionReport(id, report, modelUsed);
    const updated = await getBrowserSessionById(id);
    if (!updated) throw new Error('Session introuvable.');
    return updated;
  },

  deleteSession: async (id: string): Promise<{ ok: boolean }> => {
    const deleted = await deleteBrowserSession(id);
    if (!deleted) throw new Error('Session introuvable.');
    return { ok: true };
  },

  getGame: async (id: string): Promise<AnalyzedGameDetail> => {
    const game = await getBrowserGameById(id);
    if (!game) throw new Error('Partie introuvable.');
    return game;
  },

  explainMove: async (
    gameId: string,
    ply: number,
    force = false
  ): Promise<{ ply: number; explanation: string; cached: boolean }> => {
    const game = await getBrowserGameById(gameId);
    if (!game) throw new Error('Partie introuvable.');
    const move = game.moves.find((m) => m.ply === ply);
    if (!move) throw new Error('Coup introuvable dans cette partie.');

    const existing = (await getBrowserMoveExplanations(gameId))[ply];
    if (existing && !force) {
      return { ply, explanation: existing, cached: true };
    }

    const explanation = await explainBrowserMove({ game, move });
    await saveBrowserMoveExplanation(gameId, ply, explanation);
    return { ply, explanation, cached: false };
  },

  listPuzzles: async (params?: {
    status?: PuzzleStatus | 'all';
    phase?: string;
    sessionId?: string;
  }): Promise<PuzzleItem[]> => listBrowserPuzzles(params),

  recordPuzzleAttempt: async (id: string, solved: boolean): Promise<PuzzleItem> => {
    const updated = await recordBrowserPuzzleAttempt(id, solved);
    if (!updated) throw new Error('Puzzle introuvable.');
    return updated;
  },

  explainPuzzle: async (
    id: string
  ): Promise<{ explanation: string; cached: boolean }> => {
    const puzzle = await getBrowserPuzzleById(id);
    if (!puzzle) throw new Error('Puzzle introuvable.');
    if (puzzle.explanation) {
      return { explanation: puzzle.explanation, cached: true };
    }
    const game = await getBrowserGameById(puzzle.gameId);
    const explanation = await explainBrowserPuzzle(puzzle, game?.playerElo ?? 1000);
    await saveBrowserPuzzleExplanation(id, explanation);
    return { explanation, cached: false };
  },

  listChat: async (scopeType: ChatScopeType, scopeId: string): Promise<ChatMessage[]> =>
    listBrowserChatMessages(scopeType, scopeId),

  sendChatMessage: async (payload: {
    scopeType: ChatScopeType;
    scopeId: string;
    ply?: number | null;
    message: string;
  }): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage }> => {
    const scopeType = payload.scopeType;
    const scopeId = payload.scopeId.trim();
    const userMessage = payload.message.trim();
    const ply = typeof payload.ply === 'number' ? payload.ply : null;

    if (!scopeId || !userMessage) {
      throw new Error('scopeId et message sont requis.');
    }

    const history = await listBrowserChatMessages(scopeType, scopeId);
    let gameDetail: AnalyzedGameDetail | undefined;
    let sessionContext: string | undefined;
    let coachProfileContext: string | undefined;
    let playerElo: number | undefined;

    if (scopeType === 'game') {
      const found = await getBrowserGameById(scopeId);
      if (!found) throw new Error('Partie introuvable pour ce chat.');
      gameDetail = found;
    } else if (scopeType === 'coach') {
      const recentGames = await listRecentBrowserGames(scopeId, 20);
      const stats = computeSessionStats(recentGames);
      const latest = await getLatestBrowserSessionReport(scopeId);
      const puzzles = await listBrowserPuzzles({ status: 'all' });
      const prefs = getBrowserPrefs();
      const targetUser =
        scopeId.toLowerCase() === 'general'
          ? prefs.defaultUsername || latest?.username || undefined
          : scopeId;
      const recentSessions = await getPreviousBrowserSessions(targetUser ?? '', { limit: 4 });
      const latestComparison =
        recentSessions.length >= 2
          ? computeSessionComparison(
              {
                stats: recentSessions[0].stats,
                avgElo: recentSessions[0].avgElo,
                gameIds: recentSessions[0].gameIds,
              },
              recentSessions[1]
            )
          : null;
      const profileCtx = buildCoachProfileContext({
        username: targetUser,
        games: recentGames,
        stats,
        latestReport: latest?.report ?? null,
        puzzles,
        notationStyle: prefs.notationStyle,
        recentSessions,
        latestComparison,
      });
      coachProfileContext = profileCtx.contextText;
      playerElo = profileCtx.playerElo;
    } else {
      const session = await getBrowserSessionById(scopeId);
      if (!session) throw new Error('Session introuvable pour ce chat.');
      playerElo = session.avgElo;
      sessionContext = JSON.stringify({
        username: session.username,
        avgElo: session.avgElo,
        stats: session.stats,
        reportSummary: session.report?.summary ?? null,
      });
    }

    const answer = await chatBrowserCoach({
      scopeType,
      game: gameDetail,
      ply,
      sessionSummaryContext: sessionContext,
      coachProfileContext,
      playerElo,
      history,
      userMessage,
    });

    const now = Date.now();
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      scopeType,
      scopeId,
      ply,
      role: 'user',
      content: userMessage,
      createdAt: now,
    };
    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      scopeType,
      scopeId,
      ply,
      role: 'assistant',
      content: answer,
      createdAt: now + 1,
    };

    await addBrowserChatMessage(userMsg);
    await addBrowserChatMessage(assistantMsg);

    return { userMessage: userMsg, assistantMessage: assistantMsg };
  },

  clearChat: async (
    scopeType: ChatScopeType,
    scopeId: string
  ): Promise<{ ok: boolean }> => {
    await clearBrowserChatMessages(scopeType, scopeId);
    return { ok: true };
  },

  getProgression: async (): Promise<ProgressionData> => getBrowserProgressionData(),
};
