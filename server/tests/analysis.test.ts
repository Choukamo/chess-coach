import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  addChatMessage,
  clearChatMessages,
  getCachedGameByUrl,
  initDatabase,
  listChatMessages,
  listPuzzles,
  normalizeGeminiModel,
  recordPuzzleAttempt,
  resetDbForTests,
  saveAnalyzedGame,
  upsertPuzzles,
} from '../db/database.js';
import { parseOpeningName, parseTimeControl } from '../services/chesscom.js';
import {
  buildCoachProfileContext,
  sanToFrenchNotation,
  sanToPlainFrench,
} from '../services/gemini.js';
import { extractSequentialClocks, parsePgnGame } from '../services/pgnParser.js';
import { extractPuzzlesFromGame } from '../services/puzzles.js';
import { computeGamePhaseStats, computeSessionStats } from '../services/stats.js';
import {
  analyzeMovesWithStockfish,
  classifyMove,
  cpToWinPct,
  moveAccuracyFromLoss,
  StockfishEngine,
  winPctForColor,
} from '../services/stockfish.js';
import type { AnalyzedGameDetail, AnalyzedMove, CoachingReport } from '../../shared/types.js';

test('PGN sequential clock extraction survives threefold position repetitions', () => {
  const repeatedPgn = `[Event "Live Chess"]
[Site "Chess.com"]
[Result "1/2-1/2"]

1. Nf3 {[%clk 0:05:00]} 1... Nf6 {[%clk 0:05:00]} 2. Ng1 {[%clk 0:04:55]} 2... Ng8 {[%clk 0:04:52]} 3. Nf3 {[%clk 0:04:50]} 3... Nf6 {[%clk 0:04:40]} 1/2-1/2`;

  const clocks = extractSequentialClocks(repeatedPgn);
  assert.deepEqual(clocks, [300, 300, 295, 292, 290, 280]);

  const parsed = parsePgnGame(repeatedPgn, 300, 0);
  assert.equal(parsed.moves.length, 6);
  assert.equal(parsed.moves[0].clockSeconds, 300);
  assert.equal(parsed.moves[2].clockSeconds, 295);
  assert.equal(parsed.moves[2].timeSpentSeconds, 5);
  assert.equal(parsed.moves[4].clockSeconds, 290);
  assert.equal(parsed.moves[4].timeSpentSeconds, 5);
  assert.equal(parsed.moves[5].timeSpentSeconds, 12);
});

test('Chess.com time control and opening name helpers parse cleanly', () => {
  assert.deepEqual(parseTimeControl('300'), {
    baseSeconds: 300,
    incrementSeconds: 0,
    label: '5 min',
  });
  assert.deepEqual(parseTimeControl('600+5'), {
    baseSeconds: 600,
    incrementSeconds: 5,
    label: '10+5',
  });
  const op = parseOpeningName(
    'https://www.chess.com/openings/Italian-Game-Giuoco-Piano...4.c3-Nf6'
  );
  assert.equal(op.openingName, 'Italian Game Giuoco Piano');
});

test('Win% and move classification math handles White and Black perspectives accurately', () => {
  assert.ok(Math.abs(cpToWinPct(0, null) - 50) < 0.01);
  assert.equal(cpToWinPct(0, 2), 100);
  assert.equal(cpToWinPct(0, -3), 0);

  // Black advantage (-300cp from White's view) means high win% for Black
  assert.ok(winPctForColor(-300, null, 'b') > 75);
  assert.ok(winPctForColor(-300, null, 'w') < 25);

  assert.ok(moveAccuracyFromLoss(0) >= 99.9);
  assert.ok(moveAccuracyFromLoss(25) < 40);

  const blunder = classifyMove({
    ply: 20,
    playedUci: 'd1h5',
    bestMoveUci: 'e1g1',
    winPctBefore: 80,
    winPctAfter: 48,
    winPctLoss: 32,
  });
  assert.equal(blunder.classification, 'blunder');
  assert.equal(blunder.isMissedWin, true);

  const book = classifyMove({
    ply: 4,
    playedUci: 'f1c4',
    bestMoveUci: 'f1b5',
    winPctBefore: 52,
    winPctAfter: 50,
    winPctLoss: 2,
  });
  assert.equal(book.classification, 'book');
});

test('French notation conversion only translates piece letters and keeps pawn files intact', () => {
  assert.equal(sanToFrenchNotation('Nf3'), 'Cf3');
  assert.equal(sanToFrenchNotation('Qd2'), 'Dd2');
  assert.equal(sanToFrenchNotation('Bb5+'), 'Fb5+');
  assert.equal(sanToFrenchNotation('Rae1'), 'Tae1');
  assert.equal(sanToFrenchNotation('Kxf7'), 'Rxf7');
  assert.equal(sanToFrenchNotation('b4'), 'b4');
  assert.equal(sanToFrenchNotation('e8=Q+'), 'e8=D+');
});

test('WASM Stockfish fallback evaluates a real tactical position (Scholar mate defense)', async () => {
  const prevForce = process.env.FORCE_WASM_STOCKFISH;
  process.env.FORCE_WASM_STOCKFISH = '1';
  const engine = new StockfishEngine();
  try {
    assert.equal(engine.info.mode, 'wasm');
    // Black to move with mate-in-1 on f7 after 1.e4 e5 2.Qh5 Nc6 3.Bc4
    const parsed = parsePgnGame(
      '1. e4 {[%clk 0:05:00]} 1... e5 {[%clk 0:05:00]} 2. Qh5 {[%clk 0:04:58]} 2... Nc6 {[%clk 0:04:57]} 3. Bc4 {[%clk 0:04:56]} 3... Nf6 {[%clk 0:04:56]} 4. Qxf7# {[%clk 0:04:55]} 1-0',
      300,
      0
    );
    const analyzed = await analyzeMovesWithStockfish({
      moves: parsed.moves,
      playerColor: 'b',
      baseSeconds: 300,
      depth: 8,
      engine,
    });
    assert.equal(analyzed.length, 7);
    const nf6 = analyzed[5]; // 3...Nf6 allows Qxf7#
    assert.equal(nf6.san, 'Nf6');
    assert.equal(nf6.classification, 'blunder');
    assert.ok(nf6.winPctLoss > 35);
    assert.ok(nf6.isImpulsiveBlunder);
  } finally {
    engine.dispose();
    if (prevForce === undefined) delete process.env.FORCE_WASM_STOCKFISH;
    else process.env.FORCE_WASM_STOCKFISH = prevForce;
  }
});

test('SQLite caching, puzzle extraction, and attempt tracking work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-coach-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  resetDbForTests();
  await initDatabase(dbPath);

  const sampleMoves: AnalyzedMove[] = [
    {
      ply: 10,
      moveNumber: 5,
      color: 'w',
      san: 'Qd2',
      uci: 'd1d2',
      from: 'd1',
      to: 'd2',
      fenBefore: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4',
      fenAfter: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPQ1PPP/RNB1K2R b KQkq - 3 4',
      phase: 'opening',
      evalBeforeCp: 80,
      evalAfterCp: -320,
      mateBefore: null,
      mateAfter: null,
      winPctBefore: 60,
      winPctAfter: 20,
      winPctLoss: 40,
      accuracy: 15,
      bestMoveUci: 'f3g5',
      bestMoveSan: 'Ng5',
      pvUci: ['f3g5', 'g8h6'],
      pvSan: ['Ng5', 'Nh6'],
      secondBestEvalCp: 10,
      secondBestMate: null,
      classification: 'blunder',
      isMissedWin: false,
      clockSeconds: 280,
      timeSpentSeconds: 1.5,
      isZeitnot: false,
      isImpulsiveBlunder: true,
      isPlayerMove: true,
    },
  ];

  const game: AnalyzedGameDetail = {
    id: 'game-test-1',
    url: 'https://www.chess.com/game/live/999999',
    endTime: 1796000000,
    timeControl: '5 min',
    timeClass: 'blitz',
    baseSeconds: 300,
    incrementSeconds: 0,
    rated: true,
    eco: 'C50',
    openingName: 'Italian Game',
    whiteUsername: 'TestPlayer',
    blackUsername: 'Opponent',
    whiteElo: 1150,
    blackElo: 1140,
    playerColor: 'w',
    playerElo: 1150,
    opponentUsername: 'Opponent',
    opponentElo: 1140,
    playerOutcome: 'loss',
    resultText: '0-1',
    termination: 'Opponent won by checkmate',
    totalPlies: 10,
    playerAccuracy: 52.5,
    chessComAccuracy: null,
    blunders: 1,
    mistakes: 0,
    inaccuracies: 0,
    missedWins: 0,
    avgTimeSpent: 1.5,
    zeitnotBlunders: 0,
    impulsiveBlunders: 1,
    analysisDepth: 12,
    phaseStats: computeGamePhaseStats(sampleMoves),
    analyzedAt: Date.now(),
    pgn: '',
    moves: sampleMoves,
    explanations: {},
  };

  saveAnalyzedGame(game);
  const cached = getCachedGameByUrl(game.url, 'testplayer', 12);
  assert.ok(cached);
  assert.equal(cached.id, 'game-test-1');
  assert.equal(cached.fromCache, true);

  const stats = computeSessionStats([game]);
  assert.equal(stats.totalGames, 1);
  assert.equal(stats.avgBlundersPerGame, 1);
  assert.equal(stats.timeStats.impulsiveBlunders, 1);

  const extracted = extractPuzzlesFromGame(game, sampleMoves);
  assert.equal(extracted.length, 1);
  upsertPuzzles(extracted);

  const allPuzzles = listPuzzles({ status: 'all' });
  assert.equal(allPuzzles.length, 1);
  assert.equal(allPuzzles[0].status, 'new');

  const solved = recordPuzzleAttempt(allPuzzles[0].id, true);
  assert.equal(solved?.status, 'solved');
  assert.equal(solved?.solvedCount, 1);

  resetDbForTests();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('normalizeGeminiModel migrates retired 2.5 models to active Gemini models', () => {
  assert.equal(normalizeGeminiModel('gemini-2.5-flash'), 'gemini-3.5-flash-lite');
  assert.equal(normalizeGeminiModel('gemini-2.5-pro'), 'gemini-3.8-flash');
  assert.equal(normalizeGeminiModel(undefined), 'gemini-3.5-flash-lite');
  assert.equal(normalizeGeminiModel('gemini-3.6-flash'), 'gemini-3.6-flash');
  assert.equal(normalizeGeminiModel('gemini-4-hydrogen'), 'gemini-4-hydrogen');
});

test('sanToPlainFrench converts SAN moves to plain beginner French names', () => {
  assert.equal(sanToPlainFrench('Qd2'), 'Dame en d2');
  assert.equal(sanToPlainFrench('Nf3'), 'Cavalier en f3');
  assert.equal(sanToPlainFrench('Rxf2'), 'Tour prend en f2');
  assert.equal(sanToPlainFrench('e4'), 'Pion en e4');
  assert.equal(sanToPlainFrench('exd5'), 'Pion e prend en d5');
  assert.equal(sanToPlainFrench('O-O'), 'Petit roque');
  assert.equal(sanToPlainFrench('O-O-O'), 'Grand roque');
  assert.equal(sanToPlainFrench('Qxf7#'), 'Dame prend en f7 (mat)');
  assert.equal(sanToPlainFrench('e8=Q'), 'Pion en e8 (Dame)');
});

test('buildCoachProfileContext formats recent games, puzzle themes, and plain-French moves (plus empty fallback)', () => {
  const emptyStats = computeSessionStats([]);
  const emptyCtx = buildCoachProfileContext({
    username: 'Choukamo',
    games: [],
    stats: emptyStats,
    latestReport: null,
    puzzles: [],
    notationStyle: 'plain_french',
  });
  assert.equal(emptyCtx.playerElo, 900);
  assert.ok(emptyCtx.contextText.includes('Aucune partie Chess.com'));

  const moves: AnalyzedMove[] = [
    {
      ply: 10,
      moveNumber: 5,
      color: 'w',
      san: 'Qd2',
      uci: 'd1d2',
      from: 'd1',
      to: 'd2',
      fenBefore: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4',
      fenAfter: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPQ1PPP/RNB1K2R b KQkq - 3 4',
      phase: 'opening',
      evalBeforeCp: 80,
      evalAfterCp: -320,
      mateBefore: null,
      mateAfter: null,
      winPctBefore: 60,
      winPctAfter: 20,
      winPctLoss: 40,
      accuracy: 15,
      bestMoveUci: 'f3g5',
      bestMoveSan: 'Ng5',
      pvUci: ['f3g5', 'g8h6'],
      pvSan: ['Ng5', 'Nh6'],
      secondBestEvalCp: 10,
      secondBestMate: null,
      classification: 'blunder',
      isMissedWin: false,
      clockSeconds: 280,
      timeSpentSeconds: 1.5,
      isZeitnot: false,
      isImpulsiveBlunder: true,
      isPlayerMove: true,
    },
    {
      ply: 14,
      moveNumber: 7,
      color: 'w',
      san: 'O-O',
      uci: 'e1g1',
      from: 'e1',
      to: 'g1',
      fenBefore: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4',
      fenAfter: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 3 4',
      phase: 'middlegame',
      evalBeforeCp: 90,
      evalAfterCp: -90,
      mateBefore: null,
      mateAfter: null,
      winPctBefore: 56,
      winPctAfter: 38,
      winPctLoss: 18,
      accuracy: 45,
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      pvUci: ['e2e4'],
      pvSan: ['e4'],
      secondBestEvalCp: 20,
      secondBestMate: null,
      classification: 'mistake',
      isMissedWin: false,
      clockSeconds: 240,
      timeSpentSeconds: 6,
      isZeitnot: false,
      isImpulsiveBlunder: false,
      isPlayerMove: true,
    },
  ];

  const sampleGame: AnalyzedGameDetail = {
    id: 'game-ctx-1',
    url: 'https://www.chess.com/game/live/123456',
    endTime: 1796000000,
    timeControl: '5 min',
    timeClass: 'blitz',
    baseSeconds: 300,
    incrementSeconds: 0,
    rated: true,
    eco: 'C50',
    openingName: 'Italian Game',
    whiteUsername: 'Choukamo',
    blackUsername: 'RivalPlayer',
    whiteElo: 1150,
    blackElo: 1140,
    playerColor: 'w',
    playerElo: 1150,
    opponentUsername: 'RivalPlayer',
    opponentElo: 1140,
    playerOutcome: 'loss',
    resultText: '0-1',
    termination: 'RivalPlayer won by checkmate',
    totalPlies: 14,
    playerAccuracy: 62.5,
    chessComAccuracy: null,
    blunders: 1,
    mistakes: 1,
    inaccuracies: 0,
    missedWins: 0,
    avgTimeSpent: 3.7,
    zeitnotBlunders: 0,
    impulsiveBlunders: 1,
    analysisDepth: 10,
    phaseStats: computeGamePhaseStats(moves),
    analyzedAt: Date.now(),
    pgn: '',
    moves,
    explanations: {},
  };

  const stats = computeSessionStats([sampleGame]);
  const puzzles = extractPuzzlesFromGame(sampleGame, moves);
  const report: CoachingReport = {
    summary: 'Tu joues vite en début de partie.',
    strengths: ['Bonne énergie offensive'],
    recurringWeaknesses: [
      {
        title: 'Pièces laissées sans défense',
        severity: 'high',
        frequency: 'Fréquent',
        explanation: 'Tu avances trop vite.',
        actionableTip: 'Vérifie tes pièces avant de jouer.',
        exampleRefs: [],
      },
    ],
    phaseAnalysis: {
      opening: 'Correcte',
      middlegame: 'Attention aux gaffes',
      endgame: 'Peu testée',
    },
    timeManagementFeedback: 'Prends quelques secondes de plus.',
    openingRecommendations: [],
    trainingPlan: [],
    keyMomentExplanations: {},
    generatedAt: Date.now(),
    modelUsed: 'gemini-3.5-flash-lite',
    coachingStyle: 'pedagogue',
  };

  const ctx = buildCoachProfileContext({
    username: 'Choukamo',
    games: [sampleGame],
    stats,
    latestReport: report,
    puzzles,
    notationStyle: 'plain_french',
  });

  assert.equal(ctx.playerElo, 1150);
  assert.ok(ctx.contextText.includes('Italian Game'));
  assert.ok(ctx.contextText.includes('RivalPlayer'));
  assert.ok(ctx.contextText.includes("THÈMES D'ERREURS RÉCURRENTS (PUZZLES)"));
  assert.ok(ctx.contextText.includes('Dame en d2'));
  assert.ok(ctx.contextText.includes('Cavalier en g5'));
  assert.ok(ctx.contextText.includes('Petit roque'));
  assert.ok(ctx.contextText.includes('Pion en e4'));
  assert.ok(!ctx.contextText.includes('Qd2'));
  assert.ok(!ctx.contextText.includes('Ng5'));
  assert.ok(!ctx.contextText.includes('O-O'));
});

test('chat_messages persists and clears coach scope conversations in SQLite', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-coach-chat-'));
  const dbPath = path.join(tmpDir, 'chat.sqlite');
  resetDbForTests();
  await initDatabase(dbPath);

  addChatMessage({
    id: 'msg-1',
    scopeType: 'coach',
    scopeId: 'choukamo',
    ply: null,
    role: 'user',
    content: 'Comment éviter de perdre mes pièces ?',
    createdAt: 1000,
  });
  addChatMessage({
    id: 'msg-2',
    scopeType: 'coach',
    scopeId: 'choukamo',
    ply: null,
    role: 'assistant',
    content: 'Vérifie toujours les attaques adverses avant de bouger.',
    createdAt: 1001,
  });

  const saved = listChatMessages('coach', 'choukamo');
  assert.equal(saved.length, 2);
  assert.equal(saved[0].scopeType, 'coach');
  assert.equal(saved[1].role, 'assistant');

  clearChatMessages('coach', 'choukamo');
  assert.equal(listChatMessages('coach', 'choukamo').length, 0);

  resetDbForTests();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
