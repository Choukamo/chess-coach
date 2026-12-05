import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import type { AnalysisFilters, AppSettings, ChatScopeType, PuzzleStatus } from '../../shared/types.js';
import {
  addChatMessage,
  clearChatMessages,
  deleteSession,
  deleteSetting,
  getGameById,
  getLatestSessionReport,
  getMoveExplanationsForGame,
  getPreviousSessionsForUser,
  getProgressionData,
  getPuzzleById,
  getSessionById,
  getStoredPreferences,
  listChatMessages,
  listPuzzles,
  listRecentAnalyzedGames,
  listSessions,
  recordPuzzleAttempt,
  saveMoveExplanation,
  savePuzzleExplanation,
  setSetting,
  updateSessionReport,
} from '../db/database.js';
import {
  getAnalysisJob,
  startAnalysisJob,
  subscribeToAnalysisJob,
} from '../services/analyzer.js';
import { fetchPlayerProfile } from '../services/chesscom.js';
import {
  buildCoachProfileContext,
  chatWithCoachGemini,
  explainMoveWithGemini,
  explainPuzzleWithGemini,
  generateSessionReport,
  resolveGeminiConfig,
} from '../services/gemini.js';
import { computeSessionComparison, computeSessionStats } from '../services/stats.js';

function parseChatScopeType(raw: unknown): ChatScopeType {
  if (raw === 'session' || raw === 'coach') return raw;
  return 'game';
}
import { detectStockfishEngine } from '../services/stockfish.js';

export const apiRouter = express.Router();

function maskApiKey(key: string | null): string | null {
  if (!key) return null;
  if (key.length <= 10) return '••••••••';
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

function buildAppSettingsResponse(): AppSettings {
  const prefs = getStoredPreferences();
  const resolved = resolveGeminiConfig();
  const engineInfo = detectStockfishEngine();

  return {
    defaultUsername: prefs.defaultUsername,
    geminiModel: prefs.geminiModel,
    coachingStyle: prefs.coachingStyle,
    notationStyle: prefs.notationStyle,
    defaultDepth: prefs.defaultDepth,
    hasGeminiKey: Boolean(resolved.apiKey),
    geminiKeySource: resolved.source,
    geminiKeyMasked: maskApiKey(resolved.apiKey),
    stockfishEngine: {
      mode: engineInfo.mode,
      label: engineInfo.label,
    },
  };
}

apiRouter.get('/health', (_req: Request, res: Response) => {
  const engine = detectStockfishEngine();
  const gemini = resolveGeminiConfig();
  res.json({
    ok: true,
    stockfish: { mode: engine.mode, label: engine.label },
    geminiConfigured: Boolean(gemini.apiKey),
    geminiModel: gemini.model,
  });
});

apiRouter.get('/settings', (_req: Request, res: Response) => {
  res.json(buildAppSettingsResponse());
});

apiRouter.put('/settings', (req: Request, res: Response) => {
  const body = req.body as Partial<{
    defaultUsername: string;
    geminiModel: 'gemini-3.5-flash-lite' | 'gemini-3.6-flash' | 'gemini-3.8-flash' | 'gemini-4-hydrogen';
    coachingStyle: 'pedagogue' | 'direct' | 'concis';
    notationStyle: 'plain_french' | 'international' | 'french';
    defaultDepth: number;
    geminiApiKey: string;
    clearGeminiKey: boolean;
  }>;

  if (typeof body.defaultUsername === 'string') {
    setSetting('default_username', body.defaultUsername.trim());
  }
  if (
    body.geminiModel === 'gemini-3.5-flash-lite' ||
    body.geminiModel === 'gemini-3.6-flash' ||
    body.geminiModel === 'gemini-3.8-flash' ||
    body.geminiModel === 'gemini-4-hydrogen'
  ) {
    setSetting('gemini_model', body.geminiModel);
  }
  if (
    body.coachingStyle === 'pedagogue' ||
    body.coachingStyle === 'direct' ||
    body.coachingStyle === 'concis'
  ) {
    setSetting('coaching_style', body.coachingStyle);
  }
  if (
    body.notationStyle === 'plain_french' ||
    body.notationStyle === 'international' ||
    body.notationStyle === 'french'
  ) {
    setSetting('notation_style_v2', body.notationStyle);
  }
  if (typeof body.defaultDepth === 'number' && Number.isFinite(body.defaultDepth)) {
    const clamped = Math.max(8, Math.min(18, Math.round(body.defaultDepth)));
    setSetting('default_depth', String(clamped));
  }
  if (body.clearGeminiKey) {
    deleteSetting('gemini_api_key');
  } else if (typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()) {
    setSetting('gemini_api_key', body.geminiApiKey.trim());
  }

  res.json(buildAppSettingsResponse());
});

apiRouter.get('/chesscom/player/:username', async (req: Request, res: Response) => {
  try {
    const username = String(req.params.username ?? '');
    const profile = await fetchPlayerProfile(username);
    res.json(profile);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur Chess.com.';
    res.status(msg.includes('introuvable') ? 404 : 400).json({ error: msg });
  }
});

apiRouter.post('/analyses', (req: Request, res: Response) => {
  const body = req.body as Partial<AnalysisFilters>;
  const username = (body.username ?? '').trim();
  if (!username) {
    res.status(400).json({ error: 'Le pseudo Chess.com est requis.' });
    return;
  }

  const prefs = getStoredPreferences();
  const count = Math.max(1, Math.min(50, Number(body.count) || 10));
  const depth = Math.max(8, Math.min(18, Number(body.depth) || prefs.defaultDepth || 10));

  const filters: AnalysisFilters = {
    username,
    count,
    timePreset: body.timePreset ?? '5_and_10',
    timeClasses: Array.isArray(body.timeClasses) ? body.timeClasses : undefined,
    color: body.color ?? 'all',
    resultFilter: body.resultFilter ?? 'all',
    ratedOnly: Boolean(body.ratedOnly ?? false),
    depth,
    generateAiReport: body.generateAiReport !== false,
  };

  if (!prefs.defaultUsername) {
    setSetting('default_username', username);
  }

  const job = startAnalysisJob(filters);
  res.status(202).json(job);
});

apiRouter.get('/analyses/jobs/:jobId', (req: Request, res: Response) => {
  const job = getAnalysisJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Job d’analyse introuvable.' });
    return;
  }
  res.json(job);
});

apiRouter.get('/analyses/jobs/:jobId/stream', (req: Request, res: Response) => {
  const jobId = String(req.params.jobId);
  const current = getAnalysisJob(jobId);
  if (!current) {
    res.status(404).json({ error: 'Job d’analyse introuvable.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (state: unknown) => {
    res.write(`data: ${JSON.stringify(state)}\n\n`);
  };

  sendEvent(current);

  if (current.status === 'done' || current.status === 'error') {
    res.end();
    return;
  }

  const unsubscribe = subscribeToAnalysisJob(jobId, (state) => {
    sendEvent(state);
    if (state.status === 'done' || state.status === 'error') {
      unsubscribe();
      res.end();
    }
  });

  req.on('close', () => {
    unsubscribe();
  });
});

apiRouter.get('/sessions', (_req: Request, res: Response) => {
  res.json(listSessions());
});

apiRouter.get('/sessions/:id', (req: Request, res: Response) => {
  const session = getSessionById(String(req.params.id));
  if (!session) {
    res.status(404).json({ error: 'Session introuvable.' });
    return;
  }
  res.json(session);
});

apiRouter.post('/sessions/:id/regenerate-report', async (req: Request, res: Response) => {
  try {
    const sessionId = String(req.params.id);
    const session = getSessionById(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session introuvable.' });
      return;
    }

    const detailedGames = session.games
      .map((g) => getGameById(g.id))
      .filter((g): g is NonNullable<typeof g> => g !== null);

    const previousSessions = getPreviousSessionsForUser(session.username, {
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

    const { report, modelUsed } = await generateSessionReport({
      username: session.username,
      stats: session.stats,
      games: detailedGames,
      previousSessions,
      comparison,
    });

    updateSessionReport(sessionId, report, modelUsed);
    res.json(getSessionById(sessionId));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur Gemini.';
    res.status(400).json({ error: msg });
  }
});

apiRouter.delete('/sessions/:id', (req: Request, res: Response) => {
  const deleted = deleteSession(String(req.params.id));
  if (!deleted) {
    res.status(404).json({ error: 'Session introuvable.' });
    return;
  }
  res.json({ ok: true });
});

apiRouter.get('/games/:id', (req: Request, res: Response) => {
  const game = getGameById(String(req.params.id));
  if (!game) {
    res.status(404).json({ error: 'Partie introuvable.' });
    return;
  }
  res.json(game);
});

apiRouter.post('/games/:id/moves/:ply/explain', async (req: Request, res: Response) => {
  try {
    const gameId = String(req.params.id);
    const ply = Number(req.params.ply);
    const game = getGameById(gameId);
    if (!game) {
      res.status(404).json({ error: 'Partie introuvable.' });
      return;
    }
    const move = game.moves.find((m) => m.ply === ply);
    if (!move) {
      res.status(404).json({ error: 'Coup introuvable dans cette partie.' });
      return;
    }

    const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
    const existing = getMoveExplanationsForGame(gameId)[ply];
    if (existing && !force) {
      res.json({ ply, explanation: existing, cached: true });
      return;
    }

    const explanation = await explainMoveWithGemini({ game, move });
    saveMoveExplanation(gameId, ply, explanation);
    res.json({ ply, explanation, cached: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur lors de l’explication IA.';
    res.status(400).json({ error: msg });
  }
});

apiRouter.get('/puzzles', (req: Request, res: Response) => {
  const status = req.query.status ? String(req.query.status) : 'all';
  const phase = req.query.phase ? String(req.query.phase) : 'all';
  const sessionId = req.query.sessionId ? String(req.query.sessionId) : undefined;

  const puzzles = listPuzzles({
    status: status as PuzzleStatus | 'all',
    phase,
    sessionId,
  });
  res.json(puzzles);
});

apiRouter.post('/puzzles/:id/attempt', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const solved = Boolean((req.body as { solved?: boolean } | undefined)?.solved);
  const updated = recordPuzzleAttempt(id, solved);
  if (!updated) {
    res.status(404).json({ error: 'Puzzle introuvable.' });
    return;
  }
  res.json(updated);
});

apiRouter.post('/puzzles/:id/explain', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const puzzle = getPuzzleById(id);
    if (!puzzle) {
      res.status(404).json({ error: 'Puzzle introuvable.' });
      return;
    }
    if (puzzle.explanation) {
      res.json({ explanation: puzzle.explanation, cached: true });
      return;
    }
    const game = getGameById(puzzle.gameId);
    const explanation = await explainPuzzleWithGemini(puzzle, game?.playerElo ?? 1000);
    savePuzzleExplanation(id, explanation);
    res.json({ explanation, cached: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur Gemini.';
    res.status(400).json({ error: msg });
  }
});

apiRouter.get('/chat', (req: Request, res: Response) => {
  const scopeType = parseChatScopeType(req.query.scopeType);
  const scopeId = String(req.query.scopeId ?? '');
  if (!scopeId) {
    res.status(400).json({ error: 'scopeId requis.' });
    return;
  }
  res.json(listChatMessages(scopeType, scopeId));
});

apiRouter.post('/chat', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      scopeType?: ChatScopeType;
      scopeId?: string;
      ply?: number | null;
      message?: string;
    };

    const scopeType = parseChatScopeType(body.scopeType);
    const scopeId = (body.scopeId ?? '').trim();
    const userMessage = (body.message ?? '').trim();
    const ply = typeof body.ply === 'number' ? body.ply : null;

    if (!scopeId || !userMessage) {
      res.status(400).json({ error: 'scopeId et message sont requis.' });
      return;
    }

    const history = listChatMessages(scopeType, scopeId);

    let gameDetail;
    let sessionContext: string | undefined;
    let coachProfileContext: string | undefined;
    let playerElo: number | undefined;

    if (scopeType === 'game') {
      gameDetail = getGameById(scopeId) ?? undefined;
      if (!gameDetail) {
        res.status(404).json({ error: 'Partie introuvable pour ce chat.' });
        return;
      }
    } else if (scopeType === 'coach') {
      const recentGames = listRecentAnalyzedGames(scopeId, 20);
      const stats = computeSessionStats(recentGames);
      const latest = getLatestSessionReport(scopeId);
      const puzzles = listPuzzles({ status: 'all' });
      const prefs = getStoredPreferences();
      const targetUser =
        scopeId.toLowerCase() === 'general'
          ? prefs.defaultUsername || latest?.username || undefined
          : scopeId;
      const recentSessions = getPreviousSessionsForUser(targetUser ?? '', { limit: 4 });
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
      const session = getSessionById(scopeId);
      if (!session) {
        res.status(404).json({ error: 'Session introuvable pour ce chat.' });
        return;
      }
      playerElo = session.avgElo;
      sessionContext = JSON.stringify({
        username: session.username,
        avgElo: session.avgElo,
        stats: session.stats,
        reportSummary: session.report?.summary ?? null,
      });
    }

    const answer = await chatWithCoachGemini({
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
    const userMsg = {
      id: crypto.randomUUID(),
      scopeType,
      scopeId,
      ply,
      role: 'user' as const,
      content: userMessage,
      createdAt: now,
    };
    const assistantMsg = {
      id: crypto.randomUUID(),
      scopeType,
      scopeId,
      ply,
      role: 'assistant' as const,
      content: answer,
      createdAt: now + 1,
    };

    addChatMessage(userMsg);
    addChatMessage(assistantMsg);

    res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur lors du chat coach.';
    res.status(400).json({ error: msg });
  }
});

apiRouter.delete('/chat', (req: Request, res: Response) => {
  const scopeType = parseChatScopeType(req.query.scopeType);
  const scopeId = String(req.query.scopeId ?? '');
  if (!scopeId) {
    res.status(400).json({ error: 'scopeId requis.' });
    return;
  }
  clearChatMessages(scopeType, scopeId);
  res.json({ ok: true });
});

apiRouter.get('/progression', (_req: Request, res: Response) => {
  res.json(getProgressionData());
});
