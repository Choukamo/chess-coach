import { normalizeGeminiModel } from '../../shared/geminiPrompts';
import {
  computeSessionComparison,
  type PreviousSessionSnapshot,
} from '../../shared/stats';
import type {
  AnalysisFilters,
  AnalyzedGameDetail,
  AnalyzedGameSummary,
  AppSettings,
  ChatMessage,
  ChatScopeType,
  CoachingReport,
  CoachingStyle,
  GeminiModelId,
  NotationStyle,
  ProgressionData,
  PuzzleItem,
  PuzzleStatus,
  SessionDetail,
  SessionStats,
  SessionSummary,
} from '../../shared/types';

const LS_API_KEY = 'chess_coach_gemini_api_key';
const LS_PREFS = 'chess_coach_prefs_v2';
const IDB_NAME = 'chess_coach_db_v1';
const IDB_VERSION = 1;

export interface BrowserPreferences {
  defaultUsername: string;
  geminiModel: GeminiModelId;
  coachingStyle: CoachingStyle;
  notationStyle: NotationStyle;
  defaultDepth: number;
}

interface StoredBrowserGame extends AnalyzedGameDetail {
  ownerUsername: string;
}

interface StoredBrowserSession {
  id: string;
  username: string;
  createdAt: number;
  filters: AnalysisFilters;
  gameIds: string[];
  depth: number;
  avgElo: number;
  stats: SessionStats;
  report: CoachingReport | null;
  geminiModel: string | null;
  status: 'completed' | 'partial_no_ai' | 'failed';
  errorMessage: string | null;
}

interface StoredMoveExplanation {
  key: string;
  gameId: string;
  ply: number;
  explanation: string;
  createdAt: number;
}

export function getBrowserPrefs(): BrowserPreferences {
  try {
    const raw = localStorage.getItem(LS_PREFS);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BrowserPreferences>;
      const notation = parsed.notationStyle;
      const style = parsed.coachingStyle;
      return {
        defaultUsername: typeof parsed.defaultUsername === 'string' ? parsed.defaultUsername : '',
        geminiModel: normalizeGeminiModel(parsed.geminiModel),
        coachingStyle:
          style === 'direct' || style === 'concis' || style === 'pedagogue'
            ? style
            : 'pedagogue',
        notationStyle:
          notation === 'international' || notation === 'french' || notation === 'plain_french'
            ? notation
            : 'plain_french',
        defaultDepth:
          typeof parsed.defaultDepth === 'number'
            ? Math.max(8, Math.min(18, Math.round(parsed.defaultDepth)))
            : 10,
      };
    }
  } catch {
    // Ignore storage parse failure
  }
  return {
    defaultUsername: '',
    geminiModel: 'gemini-3.5-flash-lite',
    coachingStyle: 'pedagogue',
    notationStyle: 'plain_french',
    defaultDepth: 10,
  };
}

export function saveBrowserPrefs(prefs: BrowserPreferences): void {
  localStorage.setItem(LS_PREFS, JSON.stringify(prefs));
}

export function getBrowserApiKey(): string {
  try {
    return (localStorage.getItem(LS_API_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function setBrowserApiKey(key: string): void {
  const clean = key.trim();
  if (clean) {
    localStorage.setItem(LS_API_KEY, clean);
  } else {
    localStorage.removeItem(LS_API_KEY);
  }
}

export function clearBrowserApiKey(): void {
  localStorage.removeItem(LS_API_KEY);
}

function maskKey(key: string): string | null {
  if (!key) return null;
  if (key.length <= 10) return '••••••';
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

export function buildBrowserAppSettings(): AppSettings {
  const prefs = getBrowserPrefs();
  const apiKey = getBrowserApiKey();
  return {
    defaultUsername: prefs.defaultUsername,
    geminiModel: prefs.geminiModel,
    coachingStyle: prefs.coachingStyle,
    notationStyle: prefs.notationStyle,
    defaultDepth: prefs.defaultDepth,
    hasGeminiKey: Boolean(apiKey),
    geminiKeySource: apiKey ? 'browser' : 'none',
    geminiKeyMasked: maskKey(apiKey),
    stockfishEngine: {
      mode: 'wasm',
      label: 'Stockfish 19 WASM (navigateur)',
    },
  };
}

export function updateBrowserSettings(payload: {
  defaultUsername?: string;
  geminiModel?: GeminiModelId;
  coachingStyle?: CoachingStyle;
  notationStyle?: NotationStyle;
  defaultDepth?: number;
  geminiApiKey?: string;
  clearGeminiKey?: boolean;
}): AppSettings {
  const cur = getBrowserPrefs();
  const next: BrowserPreferences = {
    defaultUsername:
      typeof payload.defaultUsername === 'string'
        ? payload.defaultUsername.trim()
        : cur.defaultUsername,
    geminiModel: payload.geminiModel
      ? normalizeGeminiModel(payload.geminiModel)
      : cur.geminiModel,
    coachingStyle:
      payload.coachingStyle === 'direct' ||
      payload.coachingStyle === 'concis' ||
      payload.coachingStyle === 'pedagogue'
        ? payload.coachingStyle
        : cur.coachingStyle,
    notationStyle:
      payload.notationStyle === 'international' ||
      payload.notationStyle === 'french' ||
      payload.notationStyle === 'plain_french'
        ? payload.notationStyle
        : cur.notationStyle,
    defaultDepth:
      typeof payload.defaultDepth === 'number' && Number.isFinite(payload.defaultDepth)
        ? Math.max(8, Math.min(18, Math.round(payload.defaultDepth)))
        : cur.defaultDepth,
  };
  saveBrowserPrefs(next);

  if (payload.clearGeminiKey) {
    clearBrowserApiKey();
  } else if (typeof payload.geminiApiKey === 'string' && payload.geminiApiKey.trim()) {
    setBrowserApiKey(payload.geminiApiKey.trim());
  }

  return buildBrowserAppSettings();
}

// ==========================================
// IndexedDB Layer
// ==========================================

let dbPromise: Promise<IDBDatabase> | null = null;

function openBrowserDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('games')) {
        db.createObjectStore('games', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('puzzles')) {
        db.createObjectStore('puzzles', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('moveExplanations')) {
        db.createObjectStore('moveExplanations', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('chatMessages')) {
        db.createObjectStore('chatMessages', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Impossible d'ouvrir IndexedDB."));
  });
  return dbPromise;
}

function txPromise<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  fn: (stores: Record<string, IDBObjectStore>) => Promise<T> | T
): Promise<T> {
  return openBrowserDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        const stores: Record<string, IDBObjectStore> = {};
        for (const name of storeNames) {
          stores[name] = tx.objectStore(name);
        }
        let resultValue: T;
        tx.oncomplete = () => resolve(resultValue);
        tx.onerror = () => reject(tx.error ?? new Error('Erreur IndexedDB.'));
        tx.onabort = () => reject(tx.error ?? new Error('Transaction IndexedDB annulée.'));
        Promise.resolve(fn(stores))
          .then((val) => {
            resultValue = val;
          })
          .catch((err) => {
            try {
              tx.abort();
            } catch {
              // ignore
            }
            reject(err);
          });
      })
  );
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Erreur requête IndexedDB.'));
  });
}

function stripGameToSummary(g: StoredBrowserGame): AnalyzedGameSummary {
  const { pgn: _pgn, moves: _moves, explanations: _exp, ownerUsername: _owner, fromCache: _fc, ...summary } = g;
  return summary;
}

// ==========================================
// Games & Explanations
// ==========================================

export async function getCachedBrowserGameByUrl(
  url: string,
  username: string,
  minDepth: number
): Promise<AnalyzedGameDetail | null> {
  const games = await txPromise(['games'], 'readonly', (s) =>
    idbReq<StoredBrowserGame[]>(s.games.getAll())
  );
  const found = games.find(
    (g) =>
      g.url === url &&
      g.ownerUsername.toLowerCase() === username.toLowerCase() &&
      g.analysisDepth >= minDepth
  );
  if (!found) return null;
  const explanations = await getBrowserMoveExplanations(found.id);
  const { ownerUsername: _o, ...detail } = found;
  return {
    ...detail,
    fromCache: true,
    explanations,
  };
}

export async function saveBrowserGame(
  ownerUsername: string,
  game: AnalyzedGameDetail
): Promise<void> {
  const clean: StoredBrowserGame = {
    ...game,
    fromCache: undefined,
    ownerUsername: ownerUsername.toLowerCase(),
  };
  await txPromise(['games'], 'readwrite', (s) => idbReq(s.games.put(clean)));
}

export async function getBrowserMoveExplanations(
  gameId: string
): Promise<Record<number, string>> {
  const all = await txPromise(['moveExplanations'], 'readonly', (s) =>
    idbReq<StoredMoveExplanation[]>(s.moveExplanations.getAll())
  );
  const map: Record<number, string> = {};
  for (const row of all) {
    if (row.gameId === gameId) {
      map[row.ply] = row.explanation;
    }
  }
  return map;
}

export async function saveBrowserMoveExplanation(
  gameId: string,
  ply: number,
  explanation: string
): Promise<void> {
  await txPromise(['moveExplanations', 'puzzles'], 'readwrite', async (s) => {
    await idbReq(
      s.moveExplanations.put({
        key: `${gameId}:${ply}`,
        gameId,
        ply,
        explanation,
        createdAt: Date.now(),
      } satisfies StoredMoveExplanation)
    );
    const puzzles = await idbReq<PuzzleItem[]>(s.puzzles.getAll());
    for (const p of puzzles) {
      if (p.gameId === gameId && p.ply === ply && !p.explanation) {
        await idbReq(s.puzzles.put({ ...p, explanation }));
      }
    }
  });
}

export async function getBrowserGameById(
  gameId: string
): Promise<AnalyzedGameDetail | null> {
  const found = await txPromise(['games'], 'readonly', (s) =>
    idbReq<StoredBrowserGame | undefined>(s.games.get(gameId))
  );
  if (!found) return null;
  const explanations = await getBrowserMoveExplanations(gameId);
  const { ownerUsername: _o, ...detail } = found;
  return {
    ...detail,
    explanations,
  };
}

export async function listRecentBrowserGames(
  username?: string,
  limit = 20
): Promise<AnalyzedGameDetail[]> {
  const all = await txPromise(['games'], 'readonly', (s) =>
    idbReq<StoredBrowserGame[]>(s.games.getAll())
  );
  const clean = (username ?? '').trim().toLowerCase();
  let matching =
    clean && clean !== 'general'
      ? all.filter((g) => g.ownerUsername.toLowerCase() === clean)
      : all;
  if (matching.length === 0) {
    matching = all;
  }
  return matching
    .sort((a, b) => b.endTime - a.endTime)
    .slice(0, limit)
    .map(({ ownerUsername: _o, ...detail }) => ({
      ...detail,
      explanations: {},
    }));
}

// ==========================================
// Sessions
// ==========================================

export async function saveBrowserSession(session: StoredBrowserSession): Promise<void> {
  await txPromise(['sessions'], 'readwrite', (s) => idbReq(s.sessions.put(session)));
  if (session.report?.keyMomentExplanations) {
    for (const [key, explanation] of Object.entries(session.report.keyMomentExplanations)) {
      const parts = key.split(':');
      if (parts.length === 2) {
        const gId = parts[0];
        const ply = Number(parts[1]);
        if (gId && Number.isFinite(ply) && explanation.trim()) {
          await saveBrowserMoveExplanation(gId, ply, explanation.trim());
        }
      }
    }
  }
}

export async function listBrowserSessions(): Promise<SessionSummary[]> {
  const all = await txPromise(['sessions'], 'readonly', (s) =>
    idbReq<StoredBrowserSession[]>(s.sessions.getAll())
  );
  return all
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((s) => ({
      id: s.id,
      username: s.username,
      createdAt: s.createdAt,
      filters: s.filters,
      gameCount: s.gameIds.length,
      depth: s.depth,
      avgElo: s.avgElo,
      avgAccuracy: s.stats.avgAccuracy,
      wins: s.stats.wins,
      draws: s.stats.draws,
      losses: s.stats.losses,
      blundersPerGame: s.stats.avgBlundersPerGame,
      status: s.status,
      errorMessage: s.errorMessage,
      hasReport: s.report !== null,
      geminiModel: s.geminiModel,
    }));
}

export async function getPreviousBrowserSessions(
  username: string,
  options?: { excludeSessionId?: string; beforeCreatedAt?: number; limit?: number }
): Promise<PreviousSessionSnapshot[]> {
  const all = await txPromise(['sessions'], 'readonly', (s) =>
    idbReq<StoredBrowserSession[]>(s.sessions.getAll())
  );
  const clean = username.trim().toLowerCase();
  const limit = options?.limit ?? 3;

  return all
    .filter((s) => {
      if (clean && clean !== 'general' && s.username.toLowerCase() !== clean) {
        return false;
      }
      if (options?.excludeSessionId && s.id === options.excludeSessionId) {
        return false;
      }
      if (
        typeof options?.beforeCreatedAt === 'number' &&
        !(s.createdAt < options.beforeCreatedAt)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit)
    .map((s) => ({
      id: s.id,
      username: s.username,
      createdAt: s.createdAt,
      gameCount: s.gameIds.length,
      avgElo: s.avgElo,
      stats: s.stats,
      report: s.report,
      gameIds: s.gameIds,
    }));
}

export async function getBrowserSessionById(
  sessionId: string
): Promise<SessionDetail | null> {
  const row = await txPromise(['sessions'], 'readonly', (s) =>
    idbReq<StoredBrowserSession | undefined>(s.sessions.get(sessionId))
  );
  if (!row) return null;

  const allGames = await txPromise(['games'], 'readonly', (s) =>
    idbReq<StoredBrowserGame[]>(s.games.getAll())
  );
  const gameMap = new Map(allGames.map((g) => [g.id, g]));
  const games: AnalyzedGameSummary[] = row.gameIds
    .map((id) => gameMap.get(id))
    .filter((g): g is StoredBrowserGame => Boolean(g))
    .map(stripGameToSummary);

  const prev = (
    await getPreviousBrowserSessions(row.username, {
      excludeSessionId: sessionId,
      beforeCreatedAt: row.createdAt,
      limit: 1,
    })
  )[0];
  const comparison = prev
    ? computeSessionComparison(
        { stats: row.stats, avgElo: row.avgElo, gameIds: row.gameIds },
        prev
      )
    : null;

  return {
    id: row.id,
    username: row.username,
    createdAt: row.createdAt,
    filters: row.filters,
    gameCount: row.gameIds.length,
    depth: row.depth,
    avgElo: row.avgElo,
    stats: row.stats,
    report: row.report,
    comparison,
    geminiModel: row.geminiModel,
    status: row.status,
    errorMessage: row.errorMessage,
    games,
  };
}

export async function getBrowserSessionGameDetails(
  sessionId: string
): Promise<AnalyzedGameDetail[]> {
  const row = await txPromise(['sessions'], 'readonly', (s) =>
    idbReq<StoredBrowserSession | undefined>(s.sessions.get(sessionId))
  );
  if (!row) return [];
  const list = await Promise.all(row.gameIds.map((id) => getBrowserGameById(id)));
  return list.filter((g): g is AnalyzedGameDetail => g !== null);
}

export async function updateBrowserSessionReport(
  sessionId: string,
  report: CoachingReport,
  modelUsed: string
): Promise<void> {
  const row = await txPromise(['sessions'], 'readonly', (s) =>
    idbReq<StoredBrowserSession | undefined>(s.sessions.get(sessionId))
  );
  if (!row) return;
  await saveBrowserSession({
    ...row,
    report,
    geminiModel: modelUsed,
    status: 'completed',
    errorMessage: null,
  });
}

export async function deleteBrowserSession(sessionId: string): Promise<boolean> {
  const existing = await txPromise(['sessions'], 'readonly', (s) =>
    idbReq<StoredBrowserSession | undefined>(s.sessions.get(sessionId))
  );
  if (!existing) return false;
  await txPromise(['sessions', 'chatMessages'], 'readwrite', async (s) => {
    await idbReq(s.sessions.delete(sessionId));
    const chats = await idbReq<ChatMessage[]>(s.chatMessages.getAll());
    for (const c of chats) {
      if (c.scopeType === 'session' && c.scopeId === sessionId) {
        await idbReq(s.chatMessages.delete(c.id));
      }
    }
  });
  return true;
}

export async function getLatestBrowserSessionReport(username?: string): Promise<{
  username: string;
  avgElo: number;
  gameCount: number;
  report: CoachingReport | null;
} | null> {
  const all = await txPromise(['sessions'], 'readonly', (s) =>
    idbReq<StoredBrowserSession[]>(s.sessions.getAll())
  );
  const sorted = [...all].sort((a, b) => b.createdAt - a.createdAt);
  const clean = (username ?? '').trim().toLowerCase();

  let match: StoredBrowserSession | undefined;
  if (clean && clean !== 'general') {
    match =
      sorted.find((s) => s.username.toLowerCase() === clean && s.report !== null) ??
      sorted.find((s) => s.username.toLowerCase() === clean);
  }
  if (!match) {
    match = sorted.find((s) => s.report !== null) ?? sorted[0];
  }
  if (!match) return null;

  return {
    username: match.username,
    avgElo: match.avgElo,
    gameCount: match.gameIds.length,
    report: match.report,
  };
}

// ==========================================
// Puzzles
// ==========================================

export async function upsertBrowserPuzzles(
  items: Omit<PuzzleItem, 'status' | 'attempts' | 'solvedCount' | 'lastAttemptAt'>[]
): Promise<void> {
  if (items.length === 0) return;
  await txPromise(['puzzles', 'moveExplanations'], 'readwrite', async (s) => {
    const existingList = await idbReq<PuzzleItem[]>(s.puzzles.getAll());
    const existingMap = new Map(existingList.map((p) => [p.id, p]));
    const moveExps = await idbReq<StoredMoveExplanation[]>(s.moveExplanations.getAll());
    const expMap = new Map(moveExps.map((e) => [`${e.gameId}:${e.ply}`, e.explanation]));

    for (const p of items) {
      const cachedExp = expMap.get(`${p.gameId}:${p.ply}`) ?? null;
      const existing = existingMap.get(p.id);
      if (existing) {
        await idbReq(
          s.puzzles.put({
            ...existing,
            playedMoveSan: p.playedMoveSan,
            bestMoveSan: p.bestMoveSan,
            pvUci: p.pvUci,
            pvSan: p.pvSan,
            explanation: existing.explanation ?? p.explanation ?? cachedExp,
          })
        );
      } else {
        await idbReq(
          s.puzzles.put({
            ...p,
            explanation: p.explanation ?? cachedExp,
            status: 'new',
            attempts: 0,
            solvedCount: 0,
            lastAttemptAt: null,
          } satisfies PuzzleItem)
        );
      }
    }
  });
}

export async function listBrowserPuzzles(filters?: {
  status?: PuzzleStatus | 'all';
  phase?: string;
  sessionId?: string;
}): Promise<PuzzleItem[]> {
  const allPuzzles = await txPromise(['puzzles'], 'readonly', (s) =>
    idbReq<PuzzleItem[]>(s.puzzles.getAll())
  );

  let sessionGameIds: Set<string> | null = null;
  if (filters?.sessionId) {
    const sess = await txPromise(['sessions'], 'readonly', (s) =>
      idbReq<StoredBrowserSession | undefined>(s.sessions.get(filters.sessionId!))
    );
    sessionGameIds = new Set(sess?.gameIds ?? []);
  }

  const orderWeight = (st: PuzzleStatus) => (st === 'new' ? 0 : st === 'retry' ? 1 : 2);

  return allPuzzles
    .filter((p) => {
      if (sessionGameIds && !sessionGameIds.has(p.gameId)) return false;
      if (filters?.status && filters.status !== 'all' && p.status !== filters.status) {
        return false;
      }
      if (filters?.phase && filters.phase !== 'all' && p.phase !== filters.phase) {
        return false;
      }
      return true;
    })
    .sort((a, b) => orderWeight(a.status) - orderWeight(b.status) || b.winPctLoss - a.winPctLoss);
}

export async function getBrowserPuzzleById(id: string): Promise<PuzzleItem | null> {
  const row = await txPromise(['puzzles'], 'readonly', (s) =>
    idbReq<PuzzleItem | undefined>(s.puzzles.get(id))
  );
  return row ?? null;
}

export async function recordBrowserPuzzleAttempt(
  id: string,
  solved: boolean
): Promise<PuzzleItem | null> {
  const existing = await getBrowserPuzzleById(id);
  if (!existing) return null;
  const updated: PuzzleItem = {
    ...existing,
    status: solved ? 'solved' : 'retry',
    attempts: existing.attempts + 1,
    solvedCount: existing.solvedCount + (solved ? 1 : 0),
    lastAttemptAt: Date.now(),
  };
  await txPromise(['puzzles'], 'readwrite', (s) => idbReq(s.puzzles.put(updated)));
  return updated;
}

export async function saveBrowserPuzzleExplanation(
  id: string,
  explanation: string
): Promise<void> {
  const existing = await getBrowserPuzzleById(id);
  if (!existing) return;
  await txPromise(['puzzles'], 'readwrite', (s) =>
    idbReq(s.puzzles.put({ ...existing, explanation }))
  );
}

// ==========================================
// Chat Messages
// ==========================================

export async function listBrowserChatMessages(
  scopeType: ChatScopeType,
  scopeId: string
): Promise<ChatMessage[]> {
  const all = await txPromise(['chatMessages'], 'readonly', (s) =>
    idbReq<ChatMessage[]>(s.chatMessages.getAll())
  );
  return all
    .filter((m) => m.scopeType === scopeType && m.scopeId === scopeId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function addBrowserChatMessage(msg: ChatMessage): Promise<void> {
  await txPromise(['chatMessages'], 'readwrite', (s) => idbReq(s.chatMessages.put(msg)));
}

export async function clearBrowserChatMessages(
  scopeType: ChatScopeType,
  scopeId: string
): Promise<void> {
  await txPromise(['chatMessages'], 'readwrite', async (s) => {
    const all = await idbReq<ChatMessage[]>(s.chatMessages.getAll());
    for (const m of all) {
      if (m.scopeType === scopeType && m.scopeId === scopeId) {
        await idbReq(s.chatMessages.delete(m.id));
      }
    }
  });
}

// ==========================================
// Progression
// ==========================================

export async function getBrowserProgressionData(): Promise<ProgressionData> {
  const [allSessions, allPuzzles, allGames] = await Promise.all([
    txPromise(['sessions'], 'readonly', (s) =>
      idbReq<StoredBrowserSession[]>(s.sessions.getAll())
    ),
    txPromise(['puzzles'], 'readonly', (s) => idbReq<PuzzleItem[]>(s.puzzles.getAll())),
    txPromise(['games'], 'readonly', (s) => idbReq<StoredBrowserGame[]>(s.games.getAll())),
  ]);

  const sessions = [...allSessions]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((row) => ({
      id: row.id,
      username: row.username,
      createdAt: row.createdAt,
      dateLabel: new Date(row.createdAt).toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: 'short',
      }),
      gameCount: row.gameIds.length,
      avgElo: row.avgElo,
      avgAccuracy: row.stats.avgAccuracy,
      blundersPerGame: row.stats.avgBlundersPerGame,
      mistakesPerGame: row.stats.avgMistakesPerGame,
      openingAccuracy: row.stats.phaseStats.opening.accuracy,
      middlegameAccuracy: row.stats.phaseStats.middlegame.accuracy,
      endgameAccuracy: row.stats.phaseStats.endgame.accuracy,
      zeitnotErrors: row.stats.timeStats.zeitnotErrors,
      impulsiveBlunders: row.stats.timeStats.impulsiveBlunders,
      wins: row.stats.wins,
      draws: row.stats.draws,
      losses: row.stats.losses,
    }));

  let newCount = 0;
  let retryCount = 0;
  let solvedCount = 0;
  for (const p of allPuzzles) {
    if (p.status === 'new') newCount++;
    else if (p.status === 'retry') retryCount++;
    else if (p.status === 'solved') solvedCount++;
  }
  const total = newCount + retryCount + solvedCount;
  const successRate = total > 0 ? Math.round((solvedCount / total) * 100) : 0;

  const recentGamesTrend = [...allGames]
    .sort((a, b) => b.endTime - a.endTime)
    .slice(0, 30)
    .reverse()
    .map((g) => ({
      gameId: g.id,
      dateLabel: new Date(g.endTime * 1000).toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: 'short',
      }),
      opponent: g.opponentUsername,
      elo: g.playerElo,
      accuracy: g.playerAccuracy,
      blunders: g.blunders,
      outcome: g.playerOutcome,
    }));

  return {
    sessions,
    puzzleStats: {
      total,
      newCount,
      retryCount,
      solvedCount,
      successRate,
    },
    recentGamesTrend,
  };
}
