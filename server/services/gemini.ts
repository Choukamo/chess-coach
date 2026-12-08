import { GoogleGenAI, type GenerateContentConfig } from '@google/genai';
import {
  buildChatPrompt,
  buildCoachProfileContext,
  buildExplainMovePrompt,
  buildExplainPuzzlePrompt,
  buildSessionReportRequest,
  FALLBACK_MODELS,
  mapGeminiError,
  parseSessionReportResponse,
  sanToFrenchNotation,
  sanToPlainFrench,
} from '../../shared/geminiPrompts.js';
import type {
  AnalyzedGameDetail,
  AnalyzedMove,
  ChatMessage,
  ChatScopeType,
  CoachingReport,
  CoachingStyle,
  GeminiModelId,
  NotationStyle,
  PuzzleItem,
  SessionComparison,
  SessionStats,
} from '../../shared/types.js';
import { getStoredPreferences } from '../db/database.js';
import type { PreviousSessionSnapshot } from './stats.js';

export { buildCoachProfileContext, sanToFrenchNotation, sanToPlainFrench };

async function generateWithModelFallback(
  ai: GoogleGenAI,
  primaryModel: GeminiModelId,
  contents: string,
  config: GenerateContentConfig
): Promise<{ text: string; modelUsed: GeminiModelId }> {
  const candidates: GeminiModelId[] = [
    primaryModel,
    ...FALLBACK_MODELS.filter((m) => m !== primaryModel),
  ];

  let lastErr: unknown = null;
  for (const model of candidates) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config,
      });
      return { text: (response.text ?? '').trim(), modelUsed: model };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/404|NOT_FOUND|no longer available|not found/i.test(msg)) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr ?? new Error('Aucun modèle Gemini disponible.');
}

export function resolveGeminiConfig(): {
  apiKey: string | null;
  source: 'settings' | 'env' | 'none';
  model: GeminiModelId;
  coachingStyle: CoachingStyle;
  notationStyle: NotationStyle;
} {
  const prefs = getStoredPreferences();
  if (prefs.geminiApiKey.trim()) {
    return {
      apiKey: prefs.geminiApiKey.trim(),
      source: 'settings',
      model: prefs.geminiModel,
      coachingStyle: prefs.coachingStyle,
      notationStyle: prefs.notationStyle,
    };
  }
  const envKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (envKey) {
    return {
      apiKey: envKey,
      source: 'env',
      model: prefs.geminiModel,
      coachingStyle: prefs.coachingStyle,
      notationStyle: prefs.notationStyle,
    };
  }
  return {
    apiKey: null,
    source: 'none',
    model: prefs.geminiModel,
    coachingStyle: prefs.coachingStyle,
    notationStyle: prefs.notationStyle,
  };
}

export async function generateSessionReport(params: {
  username: string;
  stats: SessionStats;
  games: AnalyzedGameDetail[];
  previousSessions?: PreviousSessionSnapshot[];
  comparison?: SessionComparison | null;
}): Promise<{ report: CoachingReport; modelUsed: string }> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error(
      'Aucune clé API Gemini configurée. Ajoutez votre clé Google AI Studio dans Réglages ou dans .env.'
    );
  }

  const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
  const { prompt, systemInstruction } = buildSessionReportRequest({
    username: params.username,
    stats: params.stats,
    previousSessions: params.previousSessions,
    comparison: params.comparison,
    coachingStyle: cfg.coachingStyle,
    notationStyle: cfg.notationStyle,
  });

  try {
    const { text, modelUsed } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
      responseMimeType: 'application/json',
    });

    const report = parseSessionReportResponse(text, modelUsed, cfg.coachingStyle);
    return { report, modelUsed };
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function explainMoveWithGemini(params: {
  game: AnalyzedGameDetail;
  move: AnalyzedMove;
}): Promise<string> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error('Clé API Gemini non configurée.');
  }

  const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
  const { prompt, systemInstruction } = buildExplainMovePrompt({
    game: params.game,
    move: params.move,
    coachingStyle: cfg.coachingStyle,
    notationStyle: cfg.notationStyle,
  });

  try {
    const { text } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function explainPuzzleWithGemini(puzzle: PuzzleItem, playerElo = 1000): Promise<string> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error('Clé API Gemini non configurée.');
  }

  const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
  const { prompt, systemInstruction } = buildExplainPuzzlePrompt({
    puzzle,
    playerElo,
    coachingStyle: cfg.coachingStyle,
    notationStyle: cfg.notationStyle,
  });

  try {
    const { text } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function chatWithCoachGemini(params: {
  scopeType: ChatScopeType;
  game?: AnalyzedGameDetail;
  ply?: number | null;
  sessionSummaryContext?: string;
  coachProfileContext?: string;
  playerElo?: number;
  history: ChatMessage[];
  userMessage: string;
}): Promise<string> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error(
      'Aucune clé API Gemini configurée. Renseignez votre clé dans Réglages pour discuter avec le coach.'
    );
  }

  const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
  const { prompt, systemInstruction } = buildChatPrompt({
    ...params,
    coachingStyle: cfg.coachingStyle,
    notationStyle: cfg.notationStyle,
  });

  try {
    const { text } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}
