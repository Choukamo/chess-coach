import { GoogleGenAI, type GenerateContentConfig } from '@google/genai';
import {
  buildChatPrompt,
  buildExplainMovePrompt,
  buildExplainPuzzlePrompt,
  buildSessionReportRequest,
  FALLBACK_MODELS,
  mapGeminiError,
  parseSessionReportResponse,
} from '../../shared/geminiPrompts';
import type { PreviousSessionSnapshot } from '../../shared/stats';
import type {
  AnalyzedGameDetail,
  AnalyzedMove,
  ChatMessage,
  ChatScopeType,
  CoachingReport,
  GeminiModelId,
  PuzzleItem,
  SessionComparison,
  SessionStats,
} from '../../shared/types';
import { getBrowserApiKey, getBrowserPrefs } from './storage';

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

function getBrowserAiClient() {
  const apiKey = getBrowserApiKey();
  if (!apiKey) {
    throw new Error(
      'Aucune clé API Gemini configurée. Ajoute ta propre clé dans Réglages (elle reste uniquement sur cet appareil).'
    );
  }
  const prefs = getBrowserPrefs();
  return {
    ai: new GoogleGenAI({ apiKey }),
    prefs,
  };
}

export async function generateBrowserSessionReport(params: {
  username: string;
  stats: SessionStats;
  games: AnalyzedGameDetail[];
  previousSessions?: PreviousSessionSnapshot[];
  comparison?: SessionComparison | null;
}): Promise<{ report: CoachingReport; modelUsed: string }> {
  const { ai, prefs } = getBrowserAiClient();
  const { prompt, systemInstruction } = buildSessionReportRequest({
    username: params.username,
    stats: params.stats,
    previousSessions: params.previousSessions,
    comparison: params.comparison,
    coachingStyle: prefs.coachingStyle,
    notationStyle: prefs.notationStyle,
  });

  try {
    const { text, modelUsed } = await generateWithModelFallback(ai, prefs.geminiModel, prompt, {
      systemInstruction,
      responseMimeType: 'application/json',
    });
    const report = parseSessionReportResponse(text, modelUsed, prefs.coachingStyle);
    return { report, modelUsed };
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function explainBrowserMove(params: {
  game: AnalyzedGameDetail;
  move: AnalyzedMove;
}): Promise<string> {
  const { ai, prefs } = getBrowserAiClient();
  const { prompt, systemInstruction } = buildExplainMovePrompt({
    game: params.game,
    move: params.move,
    coachingStyle: prefs.coachingStyle,
    notationStyle: prefs.notationStyle,
  });

  try {
    const { text } = await generateWithModelFallback(ai, prefs.geminiModel, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function explainBrowserPuzzle(
  puzzle: PuzzleItem,
  playerElo = 1000
): Promise<string> {
  const { ai, prefs } = getBrowserAiClient();
  const { prompt, systemInstruction } = buildExplainPuzzlePrompt({
    puzzle,
    playerElo,
    coachingStyle: prefs.coachingStyle,
    notationStyle: prefs.notationStyle,
  });

  try {
    const { text } = await generateWithModelFallback(ai, prefs.geminiModel, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function chatBrowserCoach(params: {
  scopeType: ChatScopeType;
  game?: AnalyzedGameDetail;
  ply?: number | null;
  sessionSummaryContext?: string;
  coachProfileContext?: string;
  playerElo?: number;
  history: ChatMessage[];
  userMessage: string;
}): Promise<string> {
  const { ai, prefs } = getBrowserAiClient();
  const { prompt, systemInstruction } = buildChatPrompt({
    ...params,
    coachingStyle: prefs.coachingStyle,
    notationStyle: prefs.notationStyle,
  });

  try {
    const { text } = await generateWithModelFallback(ai, prefs.geminiModel, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}
