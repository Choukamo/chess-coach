import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import type {
  AnalyzedGameDetail,
  AnalyzedGameSummary,
  ChatMessage,
  ChatScopeType,
  CoachingReport,
  CoachingStyle,
  NotationStyle,
  ProgressionData,
  PuzzleItem,
  PuzzleStatus,
  PuzzleTheme,
  SessionDetail,
  SessionStats,
  SessionSummary,
  AnalysisFilters,
} from '../../shared/types.js';
import {
  computeSessionComparison,
  type PreviousSessionSnapshot,
} from '../services/stats.js';

let dbInstance: Database | null = null;
let dbFilePath = '';

export function getDefaultDbPath(): string {
  return process.env.CHESS_COACH_DB_PATH
    ? path.resolve(process.env.CHESS_COACH_DB_PATH)
    : path.resolve(process.cwd(), 'data', 'chess-coach.sqlite');
}

export async function initDatabase(customPath?: string): Promise<Database> {
  if (dbInstance && (!customPath || customPath === dbFilePath)) {
    return dbInstance;
  }

  dbFilePath = customPath ?? getDefaultDbPath();
  const dir = path.dirname(dbFilePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const SQL = await initSqlJs();
  if (fs.existsSync(dbFilePath)) {
    const fileBuffer = fs.readFileSync(dbFilePath);
    dbInstance = new SQL.Database(fileBuffer);
  } else {
    dbInstance = new SQL.Database();
  }

  createSchema(dbInstance);
  saveDb();
  return dbInstance;
}

export function resetDbForTests(): void {
  if (dbInstance) {
    dbInstance.close();
  }
  dbInstance = null;
  dbFilePath = '';
}

export function getDb(): Database {
  if (!dbInstance) {
    throw new Error('La base de données SQLite n’est pas initialisée.');
  }
  return dbInstance;
}

export function saveDb(): void {
  if (!dbInstance || !dbFilePath) return;
  const data = dbInstance.export();
  const buffer = Buffer.from(data);
  const tmpPath = `${dbFilePath}.tmp`;
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, dbFilePath);
}

function createSchema(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL,
      end_time INTEGER NOT NULL,
      time_control TEXT NOT NULL,
      time_class TEXT NOT NULL,
      base_seconds INTEGER NOT NULL,
      increment_seconds INTEGER NOT NULL,
      rated INTEGER NOT NULL,
      eco TEXT NOT NULL,
      opening_name TEXT NOT NULL,
      white_username TEXT NOT NULL,
      black_username TEXT NOT NULL,
      white_elo INTEGER NOT NULL,
      black_elo INTEGER NOT NULL,
      player_color TEXT NOT NULL,
      player_elo INTEGER NOT NULL,
      opponent_username TEXT NOT NULL,
      opponent_elo INTEGER NOT NULL,
      player_outcome TEXT NOT NULL,
      result_text TEXT NOT NULL,
      termination TEXT NOT NULL,
      total_plies INTEGER NOT NULL,
      player_accuracy REAL NOT NULL,
      chesscom_accuracy REAL,
      blunders INTEGER NOT NULL,
      mistakes INTEGER NOT NULL,
      inaccuracies INTEGER NOT NULL,
      missed_wins INTEGER NOT NULL,
      avg_time_spent REAL,
      zeitnot_blunders INTEGER NOT NULL,
      impulsive_blunders INTEGER NOT NULL,
      analysis_depth INTEGER NOT NULL,
      pgn TEXT NOT NULL,
      phase_stats_json TEXT NOT NULL,
      analysis_json TEXT NOT NULL,
      analyzed_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_games_username_end ON games(username, end_time DESC);
    CREATE INDEX IF NOT EXISTS idx_games_url ON games(url);

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      filters_json TEXT NOT NULL,
      game_count INTEGER NOT NULL,
      depth INTEGER NOT NULL,
      avg_elo INTEGER NOT NULL,
      stats_json TEXT NOT NULL,
      report_json TEXT,
      gemini_model TEXT,
      status TEXT NOT NULL,
      error_message TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_created ON sessions(created_at DESC);

    CREATE TABLE IF NOT EXISTS session_games (
      session_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      position_order INTEGER NOT NULL,
      PRIMARY KEY (session_id, game_id)
    );

    CREATE TABLE IF NOT EXISTS puzzles (
      id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL,
      ply INTEGER NOT NULL,
      move_number INTEGER NOT NULL,
      player_color TEXT NOT NULL,
      fen TEXT NOT NULL,
      last_move_from TEXT,
      last_move_to TEXT,
      played_move_uci TEXT NOT NULL,
      played_move_san TEXT NOT NULL,
      best_move_uci TEXT NOT NULL,
      best_move_san TEXT NOT NULL,
      pv_uci_json TEXT NOT NULL,
      pv_san_json TEXT NOT NULL,
      eval_before_cp INTEGER NOT NULL,
      eval_after_cp INTEGER NOT NULL,
      win_pct_loss REAL NOT NULL,
      phase TEXT NOT NULL,
      theme TEXT NOT NULL,
      opening_name TEXT NOT NULL,
      opponent_username TEXT NOT NULL,
      game_date TEXT NOT NULL,
      explanation TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      attempts INTEGER NOT NULL DEFAULT 0,
      solved_count INTEGER NOT NULL DEFAULT 0,
      last_attempt_at INTEGER,
      UNIQUE (game_id, ply)
    );

    CREATE INDEX IF NOT EXISTS idx_puzzles_status ON puzzles(status);

    CREATE TABLE IF NOT EXISTS move_explanations (
      game_id TEXT NOT NULL,
      ply INTEGER NOT NULL,
      explanation TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (game_id, ply)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      scope_type TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      ply INTEGER,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_scope ON chat_messages(scope_type, scope_id, created_at ASC);
  `);
}

function queryAll(sql: string, params: SqlValue[] = []): Record<string, SqlValue>[] {
  const db = getDb();
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) stmt.bind(params);
    const rows: Record<string, SqlValue>[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function queryOne(sql: string, params: SqlValue[] = []): Record<string, SqlValue> | null {
  const rows = queryAll(sql, params);
  return rows[0] ?? null;
}

function exec(sql: string, params: SqlValue[] = []): void {
  const db = getDb();
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) stmt.bind(params);
    stmt.step();
  } finally {
    stmt.free();
  }
}

// ==========================================
// Settings
// ==========================================

export function getSetting(key: string): string | null {
  const row = queryOne('SELECT value FROM settings WHERE key = ?', [key]);
  return row ? String(row.value) : null;
}

export function setSetting(key: string, value: string): void {
  exec(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, Date.now()]
  );
  saveDb();
}

export function deleteSetting(key: string): void {
  exec('DELETE FROM settings WHERE key = ?', [key]);
  saveDb();
}

export interface StoredAppPreferences {
  defaultUsername: string;
  geminiModel:
    | 'gemini-3.5-flash-lite'
    | 'gemini-3.6-flash'
    | 'gemini-3.8-flash'
    | 'gemini-4-hydrogen';
  coachingStyle: CoachingStyle;
  notationStyle: NotationStyle;
  defaultDepth: number;
  geminiApiKey: string;
}

export function normalizeGeminiModel(
  raw?: string | null
): 'gemini-3.5-flash-lite' | 'gemini-3.6-flash' | 'gemini-3.8-flash' | 'gemini-4-hydrogen' {
  switch (raw) {
    case 'gemini-3.5-flash-lite':
    case 'gemini-3.6-flash':
    case 'gemini-3.8-flash':
    case 'gemini-4-hydrogen':
      return raw;
    case 'gemini-2.5-pro':
      return 'gemini-3.8-flash';
    default:
      return 'gemini-3.5-flash-lite';
  }
}

export function getStoredPreferences(): StoredAppPreferences {
  const model = getSetting('gemini_model');
  const style = getSetting('coaching_style');
  const notation = getSetting('notation_style_v2');
  const depthRaw = getSetting('default_depth');
  return {
    defaultUsername: getSetting('default_username') ?? '',
    geminiModel: normalizeGeminiModel(model ?? process.env.GEMINI_MODEL),
    coachingStyle:
      style === 'direct' || style === 'concis' || style === 'pedagogue'
        ? style
        : 'pedagogue',
    notationStyle:
      notation === 'international' || notation === 'french' || notation === 'plain_french'
        ? notation
        : 'plain_french',
    defaultDepth: depthRaw ? Math.max(8, Math.min(18, Number(depthRaw) || 10)) : 10,
    geminiApiKey: getSetting('gemini_api_key') ?? '',
  };
}

// ==========================================
// Games & Cache
// ==========================================

function rowToGameSummary(row: Record<string, SqlValue>): AnalyzedGameSummary {
  return {
    id: String(row.id),
    url: String(row.url),
    endTime: Number(row.end_time),
    timeControl: String(row.time_control),
    timeClass: String(row.time_class),
    baseSeconds: Number(row.base_seconds),
    incrementSeconds: Number(row.increment_seconds),
    rated: Number(row.rated) === 1,
    eco: String(row.eco),
    openingName: String(row.opening_name),
    whiteUsername: String(row.white_username),
    blackUsername: String(row.black_username),
    whiteElo: Number(row.white_elo),
    blackElo: Number(row.black_elo),
    playerColor: row.player_color === 'b' ? 'b' : 'w',
    playerElo: Number(row.player_elo),
    opponentUsername: String(row.opponent_username),
    opponentElo: Number(row.opponent_elo),
    playerOutcome: row.player_outcome as AnalyzedGameSummary['playerOutcome'],
    resultText: String(row.result_text),
    termination: String(row.termination),
    totalPlies: Number(row.total_plies),
    playerAccuracy: Number(row.player_accuracy),
    chessComAccuracy: row.chesscom_accuracy !== null ? Number(row.chesscom_accuracy) : null,
    blunders: Number(row.blunders),
    mistakes: Number(row.mistakes),
    inaccuracies: Number(row.inaccuracies),
    missedWins: Number(row.missed_wins),
    avgTimeSpent: row.avg_time_spent !== null ? Number(row.avg_time_spent) : null,
    zeitnotBlunders: Number(row.zeitnot_blunders),
    impulsiveBlunders: Number(row.impulsive_blunders),
    analysisDepth: Number(row.analysis_depth),
    phaseStats: JSON.parse(String(row.phase_stats_json)),
    analyzedAt: Number(row.analyzed_at),
  };
}

export function getCachedGameByUrl(
  url: string,
  username: string,
  minDepth: number
): AnalyzedGameDetail | null {
  const row = queryOne(
    'SELECT * FROM games WHERE url = ? AND LOWER(username) = LOWER(?) AND analysis_depth >= ?',
    [url, username, minDepth]
  );
  if (!row) return null;
  const summary = rowToGameSummary(row);
  const explanations = getMoveExplanationsForGame(summary.id);
  return {
    ...summary,
    fromCache: true,
    pgn: String(row.pgn),
    moves: JSON.parse(String(row.analysis_json)),
    explanations,
  };
}

export function saveAnalyzedGame(game: AnalyzedGameDetail): void {
  exec(
    `INSERT INTO games (
      id, url, username, end_time, time_control, time_class, base_seconds, increment_seconds,
      rated, eco, opening_name, white_username, black_username, white_elo, black_elo,
      player_color, player_elo, opponent_username, opponent_elo, player_outcome,
      result_text, termination, total_plies, player_accuracy, chesscom_accuracy,
      blunders, mistakes, inaccuracies, missed_wins, avg_time_spent,
      zeitnot_blunders, impulsive_blunders, analysis_depth, pgn, phase_stats_json,
      analysis_json, analyzed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(url) DO UPDATE SET
      username = excluded.username,
      player_color = excluded.player_color,
      player_elo = excluded.player_elo,
      opponent_username = excluded.opponent_username,
      opponent_elo = excluded.opponent_elo,
      player_outcome = excluded.player_outcome,
      player_accuracy = excluded.player_accuracy,
      blunders = excluded.blunders,
      mistakes = excluded.mistakes,
      inaccuracies = excluded.inaccuracies,
      missed_wins = excluded.missed_wins,
      avg_time_spent = excluded.avg_time_spent,
      zeitnot_blunders = excluded.zeitnot_blunders,
      impulsive_blunders = excluded.impulsive_blunders,
      analysis_depth = excluded.analysis_depth,
      phase_stats_json = excluded.phase_stats_json,
      analysis_json = excluded.analysis_json,
      analyzed_at = excluded.analyzed_at`,
    [
      game.id,
      game.url,
      game.whiteUsername && game.playerColor === 'w' ? game.whiteUsername : game.blackUsername,
      game.endTime,
      game.timeControl,
      game.timeClass,
      game.baseSeconds,
      game.incrementSeconds,
      game.rated ? 1 : 0,
      game.eco,
      game.openingName,
      game.whiteUsername,
      game.blackUsername,
      game.whiteElo,
      game.blackElo,
      game.playerColor,
      game.playerElo,
      game.opponentUsername,
      game.opponentElo,
      game.playerOutcome,
      game.resultText,
      game.termination,
      game.totalPlies,
      game.playerAccuracy,
      game.chessComAccuracy,
      game.blunders,
      game.mistakes,
      game.inaccuracies,
      game.missedWins,
      game.avgTimeSpent,
      game.zeitnotBlunders,
      game.impulsiveBlunders,
      game.analysisDepth,
      game.pgn,
      JSON.stringify(game.phaseStats),
      JSON.stringify(game.moves),
      game.analyzedAt,
    ]
  );
  saveDb();
}

export function getGameById(gameId: string): AnalyzedGameDetail | null {
  const row = queryOne('SELECT * FROM games WHERE id = ?', [gameId]);
  if (!row) return null;
  const summary = rowToGameSummary(row);
  return {
    ...summary,
    pgn: String(row.pgn),
    moves: JSON.parse(String(row.analysis_json)),
    explanations: getMoveExplanationsForGame(summary.id),
  };
}

export function listRecentAnalyzedGames(
  username?: string,
  limit = 20
): AnalyzedGameDetail[] {
  const clean = (username ?? '').trim();
  let rows: Record<string, SqlValue>[] = [];

  if (clean && clean.toLowerCase() !== 'general') {
    rows = queryAll(
      'SELECT * FROM games WHERE LOWER(username) = LOWER(?) ORDER BY end_time DESC LIMIT ?',
      [clean, limit]
    );
  }
  if (rows.length === 0) {
    rows = queryAll('SELECT * FROM games ORDER BY end_time DESC LIMIT ?', [limit]);
  }

  return rows.map((row) => {
    const summary = rowToGameSummary(row);
    let moves: AnalyzedGameDetail['moves'] = [];
    try {
      moves = JSON.parse(String(row.analysis_json));
    } catch {
      moves = [];
    }
    return {
      ...summary,
      pgn: String(row.pgn),
      moves,
      explanations: {},
    };
  });
}

// ==========================================
// Move Explanations
// ==========================================

export function getMoveExplanationsForGame(gameId: string): Record<number, string> {
  const rows = queryAll(
    'SELECT ply, explanation FROM move_explanations WHERE game_id = ?',
    [gameId]
  );
  const map: Record<number, string> = {};
  for (const r of rows) {
    map[Number(r.ply)] = String(r.explanation);
  }
  return map;
}

export function saveMoveExplanation(gameId: string, ply: number, explanation: string): void {
  exec(
    `INSERT INTO move_explanations (game_id, ply, explanation, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(game_id, ply) DO UPDATE SET explanation = excluded.explanation, created_at = excluded.created_at`,
    [gameId, ply, explanation, Date.now()]
  );
  exec(
    `UPDATE puzzles
     SET explanation = ?
     WHERE game_id = ? AND ply = ? AND (explanation IS NULL OR explanation = '')`,
    [explanation, gameId, ply]
  );
  saveDb();
}

// ==========================================
// Sessions
// ==========================================

export function saveSession(params: {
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
}): void {
  exec(
    `INSERT INTO sessions (
      id, username, created_at, filters_json, game_count, depth, avg_elo,
      stats_json, report_json, gemini_model, status, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      stats_json = excluded.stats_json,
      report_json = excluded.report_json,
      gemini_model = excluded.gemini_model,
      status = excluded.status,
      error_message = excluded.error_message`,
    [
      params.id,
      params.username,
      params.createdAt,
      JSON.stringify(params.filters),
      params.gameIds.length,
      params.depth,
      params.avgElo,
      JSON.stringify(params.stats),
      params.report ? JSON.stringify(params.report) : null,
      params.geminiModel,
      params.status,
      params.errorMessage,
    ]
  );

  exec('DELETE FROM session_games WHERE session_id = ?', [params.id]);
  params.gameIds.forEach((gameId, idx) => {
    exec(
      'INSERT OR REPLACE INTO session_games (session_id, game_id, position_order) VALUES (?, ?, ?)',
      [params.id, gameId, idx]
    );
  });

  if (params.report?.keyMomentExplanations) {
    for (const [key, explanation] of Object.entries(params.report.keyMomentExplanations)) {
      const parts = key.split(':');
      if (parts.length === 2) {
        const gId = parts[0];
        const ply = Number(parts[1]);
        if (gId && Number.isFinite(ply) && explanation.trim()) {
          saveMoveExplanation(gId, ply, explanation.trim());
        }
      }
    }
  }

  saveDb();
}

export function listSessions(): SessionSummary[] {
  const rows = queryAll('SELECT * FROM sessions ORDER BY created_at DESC');
  return rows.map((row) => {
    const stats = JSON.parse(String(row.stats_json)) as SessionStats;
    return {
      id: String(row.id),
      username: String(row.username),
      createdAt: Number(row.created_at),
      filters: JSON.parse(String(row.filters_json)),
      gameCount: Number(row.game_count),
      depth: Number(row.depth),
      avgElo: Number(row.avg_elo),
      avgAccuracy: stats.avgAccuracy,
      wins: stats.wins,
      draws: stats.draws,
      losses: stats.losses,
      blundersPerGame: stats.avgBlundersPerGame,
      status: row.status as SessionSummary['status'],
      errorMessage: row.error_message ? String(row.error_message) : null,
      hasReport: row.report_json !== null,
      geminiModel: row.gemini_model ? String(row.gemini_model) : null,
    };
  });
}

export function getPreviousSessionsForUser(
  username: string,
  options?: { excludeSessionId?: string; beforeCreatedAt?: number; limit?: number }
): PreviousSessionSnapshot[] {
  const clean = username.trim();
  const limit = options?.limit ?? 3;
  const conditions: string[] = [];
  const params: SqlValue[] = [];

  if (clean && clean.toLowerCase() !== 'general') {
    conditions.push('LOWER(username) = LOWER(?)');
    params.push(clean);
  }
  if (options?.excludeSessionId) {
    conditions.push('id != ?');
    params.push(options.excludeSessionId);
  }
  if (typeof options?.beforeCreatedAt === 'number') {
    conditions.push('created_at < ?');
    params.push(options.beforeCreatedAt);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = queryAll(
    `SELECT * FROM sessions ${where} ORDER BY created_at DESC LIMIT ?`,
    [...params, limit]
  );

  return rows.map((row) => {
    const id = String(row.id);
    const sgRows = queryAll(
      'SELECT game_id FROM session_games WHERE session_id = ? ORDER BY position_order ASC',
      [id]
    );
    return {
      id,
      username: String(row.username),
      createdAt: Number(row.created_at),
      gameCount: Number(row.game_count),
      avgElo: Number(row.avg_elo),
      stats: JSON.parse(String(row.stats_json)) as SessionStats,
      report: row.report_json ? (JSON.parse(String(row.report_json)) as CoachingReport) : null,
      gameIds: sgRows.map((sg) => String(sg.game_id)),
    };
  });
}

export function getSessionById(sessionId: string): SessionDetail | null {
  const row = queryOne('SELECT * FROM sessions WHERE id = ?', [sessionId]);
  if (!row) return null;

  const gameRows = queryAll(
    `SELECT g.* FROM games g
     JOIN session_games sg ON sg.game_id = g.id
     WHERE sg.session_id = ?
     ORDER BY sg.position_order ASC`,
    [sessionId]
  );

  const username = String(row.username);
  const createdAt = Number(row.created_at);
  const avgElo = Number(row.avg_elo);
  const stats = JSON.parse(String(row.stats_json)) as SessionStats;
  const games = gameRows.map(rowToGameSummary);
  const gameIds = games.map((g) => g.id);

  const prev = getPreviousSessionsForUser(username, {
    excludeSessionId: sessionId,
    beforeCreatedAt: createdAt,
    limit: 1,
  })[0];
  const comparison = prev
    ? computeSessionComparison({ stats, avgElo, gameIds }, prev)
    : null;

  return {
    id: String(row.id),
    username,
    createdAt,
    filters: JSON.parse(String(row.filters_json)),
    gameCount: Number(row.game_count),
    depth: Number(row.depth),
    avgElo,
    stats,
    report: row.report_json ? JSON.parse(String(row.report_json)) : null,
    comparison,
    geminiModel: row.gemini_model ? String(row.gemini_model) : null,
    status: row.status as SessionDetail['status'],
    errorMessage: row.error_message ? String(row.error_message) : null,
    games,
  };
}

export function getLatestSessionReport(username?: string): {
  username: string;
  avgElo: number;
  gameCount: number;
  report: CoachingReport | null;
} | null {
  const clean = (username ?? '').trim();
  let row: Record<string, SqlValue> | null = null;

  if (clean && clean.toLowerCase() !== 'general') {
    row = queryOne(
      'SELECT * FROM sessions WHERE LOWER(username) = LOWER(?) AND report_json IS NOT NULL ORDER BY created_at DESC LIMIT 1',
      [clean]
    );
    if (!row) {
      row = queryOne(
        'SELECT * FROM sessions WHERE LOWER(username) = LOWER(?) ORDER BY created_at DESC LIMIT 1',
        [clean]
      );
    }
  }
  if (!row) {
    row = queryOne(
      'SELECT * FROM sessions WHERE report_json IS NOT NULL ORDER BY created_at DESC LIMIT 1'
    );
  }
  if (!row) {
    row = queryOne('SELECT * FROM sessions ORDER BY created_at DESC LIMIT 1');
  }
  if (!row) return null;

  return {
    username: String(row.username),
    avgElo: Number(row.avg_elo),
    gameCount: Number(row.game_count),
    report: row.report_json ? JSON.parse(String(row.report_json)) : null,
  };
}

export function updateSessionReport(
  sessionId: string,
  report: CoachingReport,
  modelUsed: string
): void {
  exec(
    `UPDATE sessions
     SET report_json = ?, gemini_model = ?, status = 'completed', error_message = NULL
     WHERE id = ?`,
    [JSON.stringify(report), modelUsed, sessionId]
  );
  if (report.keyMomentExplanations) {
    for (const [key, explanation] of Object.entries(report.keyMomentExplanations)) {
      const parts = key.split(':');
      if (parts.length === 2) {
        const gId = parts[0];
        const ply = Number(parts[1]);
        if (gId && Number.isFinite(ply) && explanation.trim()) {
          saveMoveExplanation(gId, ply, explanation.trim());
        }
      }
    }
  }
  saveDb();
}

export function deleteSession(sessionId: string): boolean {
  const existing = queryOne('SELECT id FROM sessions WHERE id = ?', [sessionId]);
  if (!existing) return false;
  exec('DELETE FROM session_games WHERE session_id = ?', [sessionId]);
  exec('DELETE FROM chat_messages WHERE scope_type = ? AND scope_id = ?', ['session', sessionId]);
  exec('DELETE FROM sessions WHERE id = ?', [sessionId]);
  saveDb();
  return true;
}

// ==========================================
// Puzzles
// ==========================================

function rowToPuzzle(row: Record<string, SqlValue>): PuzzleItem {
  return {
    id: String(row.id),
    gameId: String(row.game_id),
    ply: Number(row.ply),
    moveNumber: Number(row.move_number),
    playerColor: row.player_color === 'b' ? 'b' : 'w',
    fen: String(row.fen),
    lastMoveFrom: row.last_move_from ? String(row.last_move_from) : null,
    lastMoveTo: row.last_move_to ? String(row.last_move_to) : null,
    playedMoveUci: String(row.played_move_uci),
    playedMoveSan: String(row.played_move_san),
    bestMoveUci: String(row.best_move_uci),
    bestMoveSan: String(row.best_move_san),
    pvUci: JSON.parse(String(row.pv_uci_json)),
    pvSan: JSON.parse(String(row.pv_san_json)),
    evalBeforeCp: Number(row.eval_before_cp),
    evalAfterCp: Number(row.eval_after_cp),
    winPctLoss: Number(row.win_pct_loss),
    phase: row.phase as PuzzleItem['phase'],
    theme: row.theme as PuzzleTheme,
    openingName: String(row.opening_name),
    opponentUsername: String(row.opponent_username),
    gameDate: String(row.game_date),
    explanation: row.explanation ? String(row.explanation) : null,
    status: row.status as PuzzleStatus,
    attempts: Number(row.attempts),
    solvedCount: Number(row.solved_count),
    lastAttemptAt: row.last_attempt_at !== null ? Number(row.last_attempt_at) : null,
  };
}

export function upsertPuzzles(puzzles: Omit<PuzzleItem, 'status' | 'attempts' | 'solvedCount' | 'lastAttemptAt'>[]): void {
  for (const p of puzzles) {
    exec(
      `INSERT INTO puzzles (
        id, game_id, ply, move_number, player_color, fen, last_move_from, last_move_to,
        played_move_uci, played_move_san, best_move_uci, best_move_san,
        pv_uci_json, pv_san_json, eval_before_cp, eval_after_cp, win_pct_loss,
        phase, theme, opening_name, opponent_username, game_date, explanation,
        status, attempts, solved_count, last_attempt_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', 0, 0, NULL)
      ON CONFLICT(game_id, ply) DO UPDATE SET
        best_move_uci = excluded.best_move_uci,
        best_move_san = excluded.best_move_san,
        pv_uci_json = excluded.pv_uci_json,
        pv_san_json = excluded.pv_san_json,
        eval_before_cp = excluded.eval_before_cp,
        eval_after_cp = excluded.eval_after_cp,
        win_pct_loss = excluded.win_pct_loss,
        theme = excluded.theme`,
      [
        p.id,
        p.gameId,
        p.ply,
        p.moveNumber,
        p.playerColor,
        p.fen,
        p.lastMoveFrom,
        p.lastMoveTo,
        p.playedMoveUci,
        p.playedMoveSan,
        p.bestMoveUci,
        p.bestMoveSan,
        JSON.stringify(p.pvUci),
        JSON.stringify(p.pvSan),
        p.evalBeforeCp,
        p.evalAfterCp,
        p.winPctLoss,
        p.phase,
        p.theme,
        p.openingName,
        p.opponentUsername,
        p.gameDate,
        p.explanation,
      ]
    );
  }
  saveDb();
}

export function listPuzzles(filters?: {
  status?: PuzzleStatus | 'all';
  phase?: string;
  sessionId?: string;
}): PuzzleItem[] {
  const conditions: string[] = [];
  const params: SqlValue[] = [];
  let joinClause = '';

  if (filters?.sessionId) {
    joinClause = 'JOIN session_games sg ON sg.game_id = p.game_id';
    conditions.push('sg.session_id = ?');
    params.push(filters.sessionId);
  }

  if (filters?.status && filters.status !== 'all') {
    conditions.push('p.status = ?');
    params.push(filters.status);
  }
  if (filters?.phase && filters.phase !== 'all') {
    conditions.push('p.phase = ?');
    params.push(filters.phase);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = queryAll(
    `SELECT p.* FROM puzzles p ${joinClause} ${where} ORDER BY CASE p.status WHEN 'new' THEN 0 WHEN 'retry' THEN 1 ELSE 2 END, p.win_pct_loss DESC`,
    params
  );
  return rows.map(rowToPuzzle);
}

export function getPuzzleById(id: string): PuzzleItem | null {
  const row = queryOne('SELECT * FROM puzzles WHERE id = ?', [id]);
  return row ? rowToPuzzle(row) : null;
}

export function recordPuzzleAttempt(id: string, solved: boolean): PuzzleItem | null {
  const existing = getPuzzleById(id);
  if (!existing) return null;
  const now = Date.now();
  const nextStatus: PuzzleStatus = solved ? 'solved' : 'retry';
  const nextAttempts = existing.attempts + 1;
  const nextSolvedCount = existing.solvedCount + (solved ? 1 : 0);

  exec(
    `UPDATE puzzles
     SET status = ?, attempts = ?, solved_count = ?, last_attempt_at = ?
     WHERE id = ?`,
    [nextStatus, nextAttempts, nextSolvedCount, now, id]
  );
  saveDb();
  return getPuzzleById(id);
}

export function savePuzzleExplanation(id: string, explanation: string): void {
  exec('UPDATE puzzles SET explanation = ? WHERE id = ?', [explanation, id]);
  saveDb();
}

// ==========================================
// Chat Messages
// ==========================================

function normalizeChatScope(value: unknown): ChatScopeType {
  if (value === 'session' || value === 'coach') return value;
  return 'game';
}

export function listChatMessages(scopeType: ChatScopeType, scopeId: string): ChatMessage[] {
  const rows = queryAll(
    'SELECT * FROM chat_messages WHERE scope_type = ? AND scope_id = ? ORDER BY created_at ASC',
    [scopeType, scopeId]
  );
  return rows.map((r) => ({
    id: String(r.id),
    scopeType: normalizeChatScope(r.scope_type),
    scopeId: String(r.scope_id),
    ply: r.ply !== null ? Number(r.ply) : null,
    role: r.role === 'assistant' ? 'assistant' : 'user',
    content: String(r.content),
    createdAt: Number(r.created_at),
  }));
}

export function addChatMessage(msg: ChatMessage): void {
  exec(
    `INSERT INTO chat_messages (id, scope_type, scope_id, ply, role, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [msg.id, msg.scopeType, msg.scopeId, msg.ply, msg.role, msg.content, msg.createdAt]
  );
  saveDb();
}

export function clearChatMessages(scopeType: ChatScopeType, scopeId: string): void {
  exec('DELETE FROM chat_messages WHERE scope_type = ? AND scope_id = ?', [scopeType, scopeId]);
  saveDb();
}

// ==========================================
// Progression
// ==========================================

export function getProgressionData(): ProgressionData {
  const sessionRows = queryAll('SELECT * FROM sessions ORDER BY created_at ASC');
  const sessions = sessionRows.map((row) => {
    const stats = JSON.parse(String(row.stats_json)) as SessionStats;
    const d = new Date(Number(row.created_at));
    const dateLabel = d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
    return {
      id: String(row.id),
      username: String(row.username),
      createdAt: Number(row.created_at),
      dateLabel,
      gameCount: Number(row.game_count),
      avgElo: Number(row.avg_elo),
      avgAccuracy: stats.avgAccuracy,
      blundersPerGame: stats.avgBlundersPerGame,
      mistakesPerGame: stats.avgMistakesPerGame,
      openingAccuracy: stats.phaseStats.opening.accuracy,
      middlegameAccuracy: stats.phaseStats.middlegame.accuracy,
      endgameAccuracy: stats.phaseStats.endgame.accuracy,
      zeitnotErrors: stats.timeStats.zeitnotErrors,
      impulsiveBlunders: stats.timeStats.impulsiveBlunders,
      wins: stats.wins,
      draws: stats.draws,
      losses: stats.losses,
    };
  });

  const puzzleRows = queryAll('SELECT status, COUNT(*) as cnt FROM puzzles GROUP BY status');
  let newCount = 0;
  let retryCount = 0;
  let solvedCount = 0;
  for (const r of puzzleRows) {
    const cnt = Number(r.cnt);
    if (r.status === 'new') newCount = cnt;
    else if (r.status === 'retry') retryCount = cnt;
    else if (r.status === 'solved') solvedCount = cnt;
  }
  const totalPuzzles = newCount + retryCount + solvedCount;
  const successRate = totalPuzzles > 0 ? Math.round((solvedCount / totalPuzzles) * 100) : 0;

  const gameRows = queryAll(
    'SELECT id, end_time, opponent_username, player_elo, player_accuracy, blunders, player_outcome FROM games ORDER BY end_time DESC LIMIT 30'
  ).reverse();

  const recentGamesTrend = gameRows.map((g) => ({
    gameId: String(g.id),
    dateLabel: new Date(Number(g.end_time) * 1000).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
    }),
    opponent: String(g.opponent_username),
    elo: Number(g.player_elo),
    accuracy: Number(g.player_accuracy),
    blunders: Number(g.blunders),
    outcome: g.player_outcome as 'win' | 'loss' | 'draw',
  }));

  return {
    sessions,
    puzzleStats: {
      total: totalPuzzles,
      newCount,
      retryCount,
      solvedCount,
      successRate,
    },
    recentGamesTrend,
  };
}
