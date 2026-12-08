export type MoveClassification =
  | 'book'
  | 'best'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export type CoachingStyle = 'pedagogue' | 'direct' | 'concis';

export type NotationStyle = 'plain_french' | 'international' | 'french';

export type TimePreset = '5_and_10' | 'blitz_5' | 'rapid_10' | 'all' | 'custom';

export type GameColorFilter = 'all' | 'white' | 'black';

export type GameResultFilter = 'all' | 'loss' | 'win' | 'draw';

export type PlayerOutcome = 'win' | 'loss' | 'draw';

export type PuzzleStatus = 'new' | 'solved' | 'retry';

export type PuzzleTheme =
  | 'mat_manque'
  | 'gain_manque'
  | 'tactique'
  | 'piece_en_prise'
  | 'finale'
  | 'ouverture';

export interface AnalysisFilters {
  username: string;
  count: number;
  timePreset: TimePreset;
  timeClasses?: ('bullet' | 'blitz' | 'rapid' | 'daily')[];
  color: GameColorFilter;
  resultFilter: GameResultFilter;
  ratedOnly: boolean;
  depth: number;
  generateAiReport?: boolean;
}

export interface ChessComProfile {
  username: string;
  avatar?: string;
  title?: string;
  country?: string;
  joined?: number;
  ratings: {
    blitz: number | null;
    rapid: number | null;
    bullet: number | null;
    daily: number | null;
  };
}

export interface AnalyzedMove {
  ply: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  phase: GamePhase;
  /** Evaluation in centipawns from White's perspective */
  evalBeforeCp: number;
  /** Evaluation in centipawns from White's perspective */
  evalAfterCp: number;
  /** Mate in N moves from White's perspective (positive = White mates) */
  mateBefore: number | null;
  /** Mate in N moves from White's perspective (positive = White mates) */
  mateAfter: number | null;
  /** Win probability (0..100) from the mover's perspective before the move */
  winPctBefore: number;
  /** Win probability (0..100) from the mover's perspective after the move */
  winPctAfter: number;
  /** Win percentage points lost by this move (>= 0) */
  winPctLoss: number;
  /** Chess.com-style move accuracy (0..100) */
  accuracy: number;
  bestMoveUci: string;
  bestMoveSan: string;
  pvUci: string[];
  pvSan: string[];
  /** 2nd best move eval from White's perspective */
  secondBestEvalCp: number | null;
  secondBestMate: number | null;
  classification: MoveClassification;
  isMissedWin: boolean;
  clockSeconds: number | null;
  timeSpentSeconds: number | null;
  isZeitnot: boolean;
  isImpulsiveBlunder: boolean;
  isPlayerMove: boolean;
}

export interface PhaseBreakdown {
  moves: number;
  accuracy: number | null;
  inaccuracies: number;
  mistakes: number;
  blunders: number;
}

export interface GamePhaseStats {
  opening: PhaseBreakdown;
  middlegame: PhaseBreakdown;
  endgame: PhaseBreakdown;
}

export interface AnalyzedGameSummary {
  id: string;
  url: string;
  endTime: number;
  timeControl: string;
  timeClass: string;
  baseSeconds: number;
  incrementSeconds: number;
  rated: boolean;
  eco: string;
  openingName: string;
  whiteUsername: string;
  blackUsername: string;
  whiteElo: number;
  blackElo: number;
  playerColor: 'w' | 'b';
  playerElo: number;
  opponentUsername: string;
  opponentElo: number;
  playerOutcome: PlayerOutcome;
  resultText: string;
  termination: string;
  totalPlies: number;
  playerAccuracy: number;
  chessComAccuracy: number | null;
  blunders: number;
  mistakes: number;
  inaccuracies: number;
  missedWins: number;
  avgTimeSpent: number | null;
  zeitnotBlunders: number;
  impulsiveBlunders: number;
  analysisDepth: number;
  phaseStats: GamePhaseStats;
  analyzedAt: number;
  fromCache?: boolean;
}

export interface AnalyzedGameDetail extends AnalyzedGameSummary {
  pgn: string;
  moves: AnalyzedMove[];
  explanations: Record<number, string>;
}

export interface OpeningStat {
  openingName: string;
  eco: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  avgAccuracy: number;
  blundersPerGame: number;
  openingPhaseAccuracy: number | null;
}

export interface CriticalMomentRef {
  gameId: string;
  opponentUsername: string;
  gameDate: string;
  playerColor: 'w' | 'b';
  openingName: string;
  ply: number;
  moveNumber: number;
  phase: GamePhase;
  playedSan: string;
  bestSan: string;
  pvSan: string[];
  classification: MoveClassification;
  isMissedWin: boolean;
  evalBeforeCp: number;
  evalAfterCp: number;
  mateBefore: number | null;
  mateAfter: number | null;
  winPctLoss: number;
  clockSeconds: number | null;
  timeSpentSeconds: number | null;
  isZeitnot: boolean;
  isImpulsiveBlunder: boolean;
  fenBefore: string;
}

export interface SessionStats {
  totalGames: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  avgElo: number;
  avgAccuracy: number;
  avgBlundersPerGame: number;
  avgMistakesPerGame: number;
  avgInaccuraciesPerGame: number;
  totalMissedWins: number;
  colorStats: {
    white: { games: number; wins: number; draws: number; losses: number; avgAccuracy: number | null };
    black: { games: number; wins: number; draws: number; losses: number; avgAccuracy: number | null };
  };
  phaseStats: GamePhaseStats;
  timeStats: {
    avgTimePerMove: number | null;
    zeitnotErrors: number;
    impulsiveBlunders: number;
    timeoutLosses: number;
    errorsInOpening: number;
    errorsInMiddlegame: number;
    errorsInEndgame: number;
  };
  openings: OpeningStat[];
  criticalMoments: CriticalMomentRef[];
}

export interface RecurringWeakness {
  title: string;
  severity: 'high' | 'medium' | 'low';
  frequency: string;
  explanation: string;
  actionableTip: string;
  exampleRefs: Array<{
    gameId: string;
    ply: number;
    label: string;
  }>;
}

export interface TrainingAction {
  priority: number;
  title: string;
  description: string;
  frequency: string;
}

export interface SessionProgressFeedback {
  headline: string;
  improved: string[];
  stillToWorkOn: string[];
  newWatchouts: string[];
}

export interface SessionComparison {
  previousSessionId: string;
  previousCreatedAt: number;
  previousGameCount: number;
  previousAvgElo: number;
  newGamesCount: number;
  deltas: {
    accuracy: number;
    blundersPerGame: number;
    mistakesPerGame: number;
    winRate: number;
    elo: number;
    openingAccuracy: number | null;
    middlegameAccuracy: number | null;
    endgameAccuracy: number | null;
    impulsiveBlundersPerGame: number;
    zeitnotErrorsPerGame: number;
  };
  previousWeaknessTitles: string[];
  autoImproved: string[];
  autoStillPresent: string[];
}

export interface CoachingReport {
  summary: string;
  strengths: string[];
  recurringWeaknesses: RecurringWeakness[];
  phaseAnalysis: {
    opening: string;
    middlegame: string;
    endgame: string;
  };
  timeManagementFeedback: string;
  openingRecommendations: Array<{
    openingName: string;
    verdict: string;
    suggestion: string;
  }>;
  trainingPlan: TrainingAction[];
  /** Keyed by `${gameId}:${ply}` */
  keyMomentExplanations: Record<string, string>;
  progressSinceLast?: SessionProgressFeedback | null;
  generatedAt: number;
  modelUsed: string;
  coachingStyle: CoachingStyle;
}

export interface SessionSummary {
  id: string;
  username: string;
  createdAt: number;
  filters: AnalysisFilters;
  gameCount: number;
  depth: number;
  avgElo: number;
  avgAccuracy: number;
  wins: number;
  draws: number;
  losses: number;
  blundersPerGame: number;
  status: 'completed' | 'partial_no_ai' | 'failed';
  errorMessage: string | null;
  hasReport: boolean;
  geminiModel: string | null;
}

export interface SessionDetail {
  id: string;
  username: string;
  createdAt: number;
  filters: AnalysisFilters;
  gameCount: number;
  depth: number;
  avgElo: number;
  stats: SessionStats;
  report: CoachingReport | null;
  comparison?: SessionComparison | null;
  geminiModel: string | null;
  status: 'completed' | 'partial_no_ai' | 'failed';
  errorMessage: string | null;
  games: AnalyzedGameSummary[];
}

export interface PuzzleItem {
  id: string;
  gameId: string;
  ply: number;
  moveNumber: number;
  playerColor: 'w' | 'b';
  fen: string;
  lastMoveFrom: string | null;
  lastMoveTo: string | null;
  playedMoveUci: string;
  playedMoveSan: string;
  bestMoveUci: string;
  bestMoveSan: string;
  pvUci: string[];
  pvSan: string[];
  evalBeforeCp: number;
  evalAfterCp: number;
  winPctLoss: number;
  phase: GamePhase;
  theme: PuzzleTheme;
  openingName: string;
  opponentUsername: string;
  gameDate: string;
  explanation: string | null;
  status: PuzzleStatus;
  attempts: number;
  solvedCount: number;
  lastAttemptAt: number | null;
}

export interface AnalysisJobState {
  jobId: string;
  username: string;
  status: 'fetching' | 'analyzing' | 'ai_coaching' | 'done' | 'error';
  message: string;
  totalGames: number;
  completedGames: number;
  cachedHits: number;
  currentGameLabel?: string;
  sessionId?: string;
  error?: string;
}

export type ChatScopeType = 'game' | 'session' | 'coach';

export interface ChatMessage {
  id: string;
  scopeType: ChatScopeType;
  scopeId: string;
  ply: number | null;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export type GeminiModelId =
  | 'gemini-3.5-flash-lite'
  | 'gemini-3.6-flash'
  | 'gemini-3.8-flash'
  | 'gemini-4-hydrogen';

export interface AppSettings {
  defaultUsername: string;
  geminiModel: GeminiModelId;
  coachingStyle: CoachingStyle;
  notationStyle: NotationStyle;
  defaultDepth: number;
  hasGeminiKey: boolean;
  geminiKeySource: 'browser' | 'settings' | 'env' | 'none';
  geminiKeyMasked: string | null;
  stockfishEngine: {
    mode: 'native' | 'wasm';
    label: string;
  };
}

export interface ProgressionData {
  sessions: Array<{
    id: string;
    username: string;
    createdAt: number;
    dateLabel: string;
    gameCount: number;
    avgElo: number;
    avgAccuracy: number;
    blundersPerGame: number;
    mistakesPerGame: number;
    openingAccuracy: number | null;
    middlegameAccuracy: number | null;
    endgameAccuracy: number | null;
    zeitnotErrors: number;
    impulsiveBlunders: number;
    wins: number;
    draws: number;
    losses: number;
  }>;
  puzzleStats: {
    total: number;
    newCount: number;
    retryCount: number;
    solvedCount: number;
    successRate: number;
  };
  recentGamesTrend: Array<{
    gameId: string;
    dateLabel: string;
    opponent: string;
    elo: number;
    accuracy: number;
    blunders: number;
    outcome: PlayerOutcome;
  }>;
}
