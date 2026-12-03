import type {
  AnalysisFilters,
  AnalysisJobState,
  AnalyzedGameDetail,
  AppSettings,
  ChatMessage,
  ChessComProfile,
  ProgressionData,
  PuzzleItem,
  PuzzleStatus,
  SessionDetail,
  SessionSummary,
} from '../../shared/types';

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

export const api = {
  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (payload: {
    defaultUsername?: string;
    geminiModel?: 'gemini-2.5-flash' | 'gemini-2.5-pro';
    coachingStyle?: 'pedagogue' | 'direct' | 'concis';
    notationStyle?: 'international' | 'french';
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

  getJob: (jobId: string) => request<AnalysisJobState>(`/api/analyses/jobs/${jobId}`),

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

  listChat: (scopeType: 'game' | 'session', scopeId: string) =>
    request<ChatMessage[]>(
      `/api/chat?scopeType=${scopeType}&scopeId=${encodeURIComponent(scopeId)}`
    ),

  sendChatMessage: (payload: {
    scopeType: 'game' | 'session';
    scopeId: string;
    ply?: number | null;
    message: string;
  }) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearChat: (scopeType: 'game' | 'session', scopeId: string) =>
    request<{ ok: boolean }>(
      `/api/chat?scopeType=${scopeType}&scopeId=${encodeURIComponent(scopeId)}`,
      { method: 'DELETE' }
    ),

  getProgression: () => request<ProgressionData>('/api/progression'),
};

export function subscribeToJob(
  jobId: string,
  onUpdate: (state: AnalysisJobState) => void,
  onError?: (err: Error) => void
): () => void {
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
