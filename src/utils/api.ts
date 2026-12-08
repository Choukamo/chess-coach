import { isBrowserJob, subscribeToBrowserJob } from '../browser/localAnalyzer';
import { localApi } from '../browser/localApi';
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

const FORCE_STANDALONE = import.meta.env.VITE_STANDALONE === 'true';
let detectedMode: 'browser' | 'server' | null = FORCE_STANDALONE ? 'browser' : null;
let detectingPromise: Promise<'browser' | 'server'> | null = null;

async function resolveMode(): Promise<'browser' | 'server'> {
  if (FORCE_STANDALONE) return 'browser';
  if (detectedMode) return detectedMode;
  if (detectingPromise) return detectingPromise;

  detectingPromise = (async () => {
    try {
      const res = await fetch('/api/settings', { cache: 'no-store' });
      const contentType = res.headers.get('content-type') ?? '';
      if (res.ok && contentType.includes('application/json')) {
        detectedMode = 'server';
        return 'server';
      }
    } catch {
      // Static hosting without local Express API
    }
    detectedMode = 'browser';
    return 'browser';
  })();

  return detectingPromise;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, {
    cache: 'no-store',
    ...options,
    headers: {
      ...headers,
      ...(options?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let errorMsg = `Erreur HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) errorMsg = body.error;
    } catch {
      // ignore
    }
    throw new Error(errorMsg);
  }

  return (await res.json()) as T;
}

const httpApi = {
  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (payload: {
    defaultUsername?: string;
    geminiModel?: GeminiModelId;
    coachingStyle?: CoachingStyle;
    notationStyle?: NotationStyle;
    defaultDepth?: number;
    geminiApiKey?: string;
    clearGeminiKey?: boolean;
  }) =>
    request<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getChessComPlayer: (username: string) =>
    request<ChessComProfile>(`/api/chesscom/player/${encodeURIComponent(username.trim())}`),

  startAnalysis: (filters: AnalysisFilters) =>
    request<AnalysisJobState>('/api/analyses', {
      method: 'POST',
      body: JSON.stringify(filters),
    }),

  listSessions: () => request<SessionSummary[]>('/api/sessions'),
  getSession: (id: string) => request<SessionDetail>(`/api/sessions/${id}`),
  regenerateSessionReport: (id: string) =>
    request<SessionDetail>(`/api/sessions/${id}/regenerate-report`, {
      method: 'POST',
    }),
  deleteSession: (id: string) =>
    request<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' }),

  getGame: (id: string) => request<AnalyzedGameDetail>(`/api/games/${id}`),
  explainMove: (gameId: string, ply: number, force = false) =>
    request<{ ply: number; explanation: string; cached: boolean }>(
      `/api/games/${gameId}/moves/${ply}/explain`,
      {
        method: 'POST',
        body: JSON.stringify({ force }),
      }
    ),

  listPuzzles: (params?: { status?: PuzzleStatus | 'all'; phase?: string; sessionId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.phase) qs.set('phase', params.phase);
    if (params?.sessionId) qs.set('sessionId', params.sessionId);
    const q = qs.toString();
    return request<PuzzleItem[]>(`/api/puzzles${q ? `?${q}` : ''}`);
  },

  recordPuzzleAttempt: (id: string, solved: boolean) =>
    request<PuzzleItem>(`/api/puzzles/${id}/attempt`, {
      method: 'POST',
      body: JSON.stringify({ solved }),
    }),

  explainPuzzle: (id: string) =>
    request<{ explanation: string; cached: boolean }>(`/api/puzzles/${id}/explain`, {
      method: 'POST',
    }),

  listChat: (scopeType: ChatScopeType, scopeId: string) =>
    request<ChatMessage[]>(
      `/api/chat?scopeType=${scopeType}&scopeId=${encodeURIComponent(scopeId)}`
    ),

  sendChatMessage: (payload: {
    scopeType: ChatScopeType;
    scopeId: string;
    ply?: number | null;
    message: string;
  }) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearChat: (scopeType: ChatScopeType, scopeId: string) =>
    request<{ ok: boolean }>(
      `/api/chat?scopeType=${scopeType}&scopeId=${encodeURIComponent(scopeId)}`,
      { method: 'DELETE' }
    ),

  getProgression: () => request<ProgressionData>('/api/progression'),
};

export const api: typeof httpApi = {
  getSettings: async () =>
    (await resolveMode()) === 'browser' ? localApi.getSettings() : httpApi.getSettings(),
  updateSettings: async (payload) =>
    (await resolveMode()) === 'browser'
      ? localApi.updateSettings(payload)
      : httpApi.updateSettings(payload),
  getChessComPlayer: async (username) =>
    (await resolveMode()) === 'browser'
      ? localApi.getChessComPlayer(username)
      : httpApi.getChessComPlayer(username),
  startAnalysis: async (filters) =>
    (await resolveMode()) === 'browser'
      ? localApi.startAnalysis(filters)
      : httpApi.startAnalysis(filters),
  listSessions: async () =>
    (await resolveMode()) === 'browser' ? localApi.listSessions() : httpApi.listSessions(),
  getSession: async (id) =>
    (await resolveMode()) === 'browser' ? localApi.getSession(id) : httpApi.getSession(id),
  regenerateSessionReport: async (id) =>
    (await resolveMode()) === 'browser'
      ? localApi.regenerateSessionReport(id)
      : httpApi.regenerateSessionReport(id),
  deleteSession: async (id) =>
    (await resolveMode()) === 'browser'
      ? localApi.deleteSession(id)
      : httpApi.deleteSession(id),
  getGame: async (id) =>
    (await resolveMode()) === 'browser' ? localApi.getGame(id) : httpApi.getGame(id),
  explainMove: async (gameId, ply, force = false) =>
    (await resolveMode()) === 'browser'
      ? localApi.explainMove(gameId, ply, force)
      : httpApi.explainMove(gameId, ply, force),
  listPuzzles: async (params) =>
    (await resolveMode()) === 'browser'
      ? localApi.listPuzzles(params)
      : httpApi.listPuzzles(params),
  recordPuzzleAttempt: async (id, solved) =>
    (await resolveMode()) === 'browser'
      ? localApi.recordPuzzleAttempt(id, solved)
      : httpApi.recordPuzzleAttempt(id, solved),
  explainPuzzle: async (id) =>
    (await resolveMode()) === 'browser'
      ? localApi.explainPuzzle(id)
      : httpApi.explainPuzzle(id),
  listChat: async (scopeType, scopeId) =>
    (await resolveMode()) === 'browser'
      ? localApi.listChat(scopeType, scopeId)
      : httpApi.listChat(scopeType, scopeId),
  sendChatMessage: async (payload) =>
    (await resolveMode()) === 'browser'
      ? localApi.sendChatMessage(payload)
      : httpApi.sendChatMessage(payload),
  clearChat: async (scopeType, scopeId) =>
    (await resolveMode()) === 'browser'
      ? localApi.clearChat(scopeType, scopeId)
      : httpApi.clearChat(scopeType, scopeId),
  getProgression: async () =>
    (await resolveMode()) === 'browser'
      ? localApi.getProgression()
      : httpApi.getProgression(),
};

export function subscribeToJob(
  jobId: string,
  onUpdate: (state: AnalysisJobState) => void,
  onError?: (err: Error) => void
): () => void {
  if (FORCE_STANDALONE || detectedMode === 'browser' || isBrowserJob(jobId)) {
    return subscribeToBrowserJob(jobId, onUpdate, onError);
  }

  const es = new EventSource(`/api/analyses/jobs/${jobId}/stream`);
  es.onmessage = (evt) => {
    try {
      const data = JSON.parse(evt.data) as AnalysisJobState;
      onUpdate(data);
      if (data.status === 'done' || data.status === 'error') {
        es.close();
      }
    } catch {
      // ignore malformed chunk
    }
  };
  es.onerror = () => {
    es.close();
    if (onError) {
      onError(new Error('Connexion SSE interrompue.'));
    }
  };
  return () => es.close();
}
