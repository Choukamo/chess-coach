import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Chess } from 'chess.js';
import type { AnalyzedMove, MoveClassification } from '../../shared/types.js';
import type { ParsedMove } from './pgnParser.js';

const require = createRequire(import.meta.url);

export interface PositionEval {
  /** Centipawns from White's perspective */
  evalCp: number;
  /** Mate in N moves from White's perspective (positive = White mates) */
  mate: number | null;
  bestMoveUci: string;
  pvUci: string[];
  secondBestEvalCp: number | null;
  secondBestMate: number | null;
}

export interface EngineInfo {
  mode: 'native' | 'wasm';
  label: string;
  command: string;
  args: string[];
}

export function detectStockfishEngine(): EngineInfo {
  if (process.env.FORCE_WASM_STOCKFISH !== '1') {
    const candidates: string[] = [];
    if (process.env.STOCKFISH_PATH) {
      candidates.push(process.env.STOCKFISH_PATH);
    }

    const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    for (const dir of pathDirs) {
      candidates.push(path.join(dir, 'stockfish'));
      candidates.push(path.join(dir, 'stockfish.exe'));
    }

    candidates.push(
      '/usr/games/stockfish',
      '/usr/local/bin/stockfish',
      '/usr/bin/stockfish',
      '/opt/homebrew/bin/stockfish'
    );

    for (const candidate of candidates) {
      try {
        if (candidate && fs.existsSync(candidate)) {
          fs.accessSync(candidate, fs.constants.X_OK);
          return {
            mode: 'native',
            label: `Stockfish natif (${path.basename(candidate)})`,
            command: candidate,
            args: [],
          };
        }
      } catch {
        // Ignore inaccessible candidate
      }
    }
  }

  // Fallback to bundled npm stockfish WASM (prefer lite-single for clean Node stability & speed)
  const stockfishPkgPath = require.resolve('stockfish/package.json');
  const stockfishDir = path.dirname(stockfishPkgPath);
  const liteSingle = path.join(stockfishDir, 'bin', 'stockfish-19-lite-single.js');
  if (fs.existsSync(liteSingle)) {
    return {
      mode: 'wasm',
      label: 'Stockfish 19 WASM intégré',
      command: process.execPath,
      args: [liteSingle],
    };
  }

  const cliPath = path.join(stockfishDir, 'scripts', 'cli.js');
  return {
    mode: 'wasm',
    label: 'Stockfish WASM intégré',
    command: process.execPath,
    args: [cliPath],
  };
}

export function cpToWinPct(cp: number, mate: number | null): number {
  if (mate !== null) {
    return mate > 0 ? 100 : 0;
  }
  const clamped = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function winPctForColor(whiteEvalCp: number, whiteMate: number | null, color: 'w' | 'b'): number {
  const whitePct = cpToWinPct(whiteEvalCp, whiteMate);
  return color === 'w' ? whitePct : 100 - whitePct;
}

export function moveAccuracyFromLoss(winPctLoss: number): number {
  const loss = Math.max(0, winPctLoss);
  const raw = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.round(Math.max(0, Math.min(100, raw)) * 10) / 10;
}

export function classifyMove(params: {
  ply: number;
  playedUci: string;
  bestMoveUci: string;
  winPctBefore: number;
  winPctAfter: number;
  winPctLoss: number;
}): { classification: MoveClassification; isMissedWin: boolean } {
  const { ply, playedUci, bestMoveUci, winPctBefore, winPctAfter, winPctLoss } = params;
  const isMissedWin = winPctBefore >= 75 && winPctAfter < 55;

  if (ply <= 6 && winPctLoss <= 5) {
    return { classification: 'book', isMissedWin: false };
  }
  if (playedUci === bestMoveUci || winPctLoss <= 2) {
    return { classification: 'best', isMissedWin: false };
  }
  if (winPctLoss <= 5) {
    return { classification: 'good', isMissedWin };
  }
  if (winPctLoss <= 10) {
    return { classification: 'inaccuracy', isMissedWin };
  }
  if (winPctLoss <= 20) {
    return { classification: 'mistake', isMissedWin };
  }
  return { classification: 'blunder', isMissedWin };
}

export function pvUciToSan(fen: string, pvUci: string[], maxMoves = 6): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pvUci.slice(0, maxMoves)) {
    if (uci.length < 4) break;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    try {
      const m = chess.move({ from, to, promotion });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

export function uciMoveToSan(fen: string, uci: string): string {
  if (!uci || uci.length < 4) return uci;
  const chess = new Chess(fen);
  try {
    const m = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    return m ? m.san : uci;
  } catch {
    return uci;
  }
}

export class StockfishEngine {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private lineListeners: Set<(line: string) => void> = new Set();
  private buffer = '';
  public readonly info: EngineInfo;
  private startposCache: Map<number, PositionEval> = new Map();

  constructor() {
    this.info = detectStockfishEngine();
  }

  private async ensureStarted(): Promise<void> {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const child = spawn(this.info.command, this.info.args, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.proc = child;
      this.buffer = '';

      const onData = (chunk: Buffer) => {
        this.buffer += chunk.toString('utf8');
        const lines = this.buffer.split(/\r?\n/);
        this.buffer = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line) continue;
          for (const listener of this.lineListeners) {
            listener(line);
          }
        }
      };

      child.stdout.on('data', onData);
      child.on('error', (err) => {
        this.proc = null;
        this.readyPromise = null;
        reject(err);
      });
      child.on('exit', () => {
        this.proc = null;
        this.readyPromise = null;
      });

      const timeout = setTimeout(() => {
        this.lineListeners.delete(initListener);
        reject(new Error('Délai dépassé lors de l’initialisation de Stockfish.'));
      }, 15000);

      let uciOk = false;
      const initListener = (line: string) => {
        if (line === 'uciok' && !uciOk) {
          uciOk = true;
          const threads = this.info.mode === 'native' ? 2 : 1;
          this.sendRaw(`setoption name Threads value ${threads}`);
          this.sendRaw('setoption name Hash value 64');
          this.sendRaw('setoption name MultiPV value 2');
          this.sendRaw('isready');
        } else if (line === 'readyok') {
          clearTimeout(timeout);
          this.lineListeners.delete(initListener);
          resolve();
        }
      };

      this.lineListeners.add(initListener);
      this.sendRaw('uci');
    });

    return this.readyPromise;
  }

  private sendRaw(cmd: string): void {
    if (this.proc && this.proc.stdin.writable) {
      this.proc.stdin.write(`${cmd}\n`);
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  public async newGame(): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureStarted();
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          this.lineListeners.delete(listener);
          reject(new Error('Timeout isready après ucinewgame'));
        }, 8000);
        const listener = (line: string) => {
          if (line === 'readyok') {
            clearTimeout(timeout);
            this.lineListeners.delete(listener);
            resolve();
          }
        };
        this.lineListeners.add(listener);
        this.sendRaw('ucinewgame');
        this.sendRaw('isready');
      });
    });
  }

  public async evaluateFen(fen: string, depth: number): Promise<PositionEval> {
    // Fast terminal position check before spawning/querying Stockfish
    const chess = new Chess(fen);
    const sideToMove = chess.turn(); // 'w' | 'b'

    if (chess.isCheckmate()) {
      // Side to move is checkmated -> -mate 0 from side-to-move's view
      return {
        evalCp: sideToMove === 'w' ? -30000 : 30000,
        mate: sideToMove === 'w' ? -1 : 1,
        bestMoveUci: '',
        pvUci: [],
        secondBestEvalCp: null,
        secondBestMate: null,
      };
    }

    if (chess.isDraw() || chess.isStalemate() || chess.isInsufficientMaterial()) {
      return {
        evalCp: 0,
        mate: null,
        bestMoveUci: '',
        pvUci: [],
        secondBestEvalCp: null,
        secondBestMate: null,
      };
    }

    const standardStart = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    if (fen === standardStart && this.startposCache.has(depth)) {
      return this.startposCache.get(depth)!;
    }

    const result = await this.enqueue(async () => {
      await this.ensureStarted();
      return new Promise<PositionEval>((resolve, reject) => {
        let bestCpWhite = 0;
        let bestMateWhite: number | null = null;
        let bestPv: string[] = [];
        let bestDepth = -1;

        let secondCpWhite: number | null = null;
        let secondMateWhite: number | null = null;
        let secondDepth = -1;

        const sign = sideToMove === 'b' ? -1 : 1;

        const timeout = setTimeout(() => {
          this.lineListeners.delete(listener);
          this.sendRaw('stop');
          reject(new Error(`Timeout Stockfish sur la position ${fen}`));
        }, 20000);

        const listener = (line: string) => {
          if (line.startsWith('info ')) {
            const depthMatch = line.match(/\bdepth (\d+)\b/);
            const mpvMatch = line.match(/\bmultipv (\d+)\b/);
            const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)\b/);
            const pvMatch = line.match(/\bpv ([a-h1-8qrbn ]+)/);

            if (!scoreMatch) return;

            const curDepth = depthMatch ? Number(depthMatch[1]) : 0;
            const multipv = mpvMatch ? Number(mpvMatch[1]) : 1;
            const kind = scoreMatch[1];
            const rawVal = Number(scoreMatch[2]);

            // Convert UCI side-to-move score to White's perspective
            let cpWhite = 0;
            let mateWhite: number | null = null;
            if (kind === 'mate') {
              mateWhite = rawVal * sign;
              cpWhite = mateWhite > 0 ? 30000 - Math.abs(rawVal) * 10 : -30000 + Math.abs(rawVal) * 10;
            } else {
              cpWhite = rawVal * sign;
            }

            const pv = pvMatch ? pvMatch[1].trim().split(/\s+/) : [];

            if (multipv === 1 && curDepth >= bestDepth) {
              bestDepth = curDepth;
              bestCpWhite = cpWhite;
              bestMateWhite = mateWhite;
              if (pv.length > 0) bestPv = pv;
            } else if (multipv === 2 && curDepth >= secondDepth) {
              secondDepth = curDepth;
              secondCpWhite = cpWhite;
              secondMateWhite = mateWhite;
            }
          } else if (line.startsWith('bestmove ')) {
            clearTimeout(timeout);
            this.lineListeners.delete(listener);
            const parts = line.split(/\s+/);
            const bm = parts[1] && parts[1] !== '(none)' ? parts[1] : bestPv[0] ?? '';
            resolve({
              evalCp: bestCpWhite,
              mate: bestMateWhite,
              bestMoveUci: bm,
              pvUci: bestPv.length > 0 ? bestPv : bm ? [bm] : [],
              secondBestEvalCp: secondCpWhite,
              secondBestMate: secondMateWhite,
            });
          }
        };

        this.lineListeners.add(listener);
        this.sendRaw(`position fen ${fen}`);
        this.sendRaw(`go depth ${depth}`);
      });
    });

    if (fen === standardStart) {
      this.startposCache.set(depth, result);
    }
    return result;
  }

  public dispose(): void {
    if (this.proc) {
      try {
        this.sendRaw('quit');
        this.proc.kill();
      } catch {
        // Ignore
      }
      this.proc = null;
      this.readyPromise = null;
    }
  }
}

let sharedEngine: StockfishEngine | null = null;

export function getSharedStockfish(): StockfishEngine {
  if (!sharedEngine) {
    sharedEngine = new StockfishEngine();
  }
  return sharedEngine;
}

export async function analyzeMovesWithStockfish(params: {
  moves: ParsedMove[];
  playerColor: 'w' | 'b';
  baseSeconds: number;
  depth: number;
  engine?: StockfishEngine;
}): Promise<AnalyzedMove[]> {
  const { moves, playerColor, baseSeconds, depth } = params;
  const engine = params.engine ?? getSharedStockfish();

  if (moves.length === 0) return [];

  await engine.newGame();

  // Evaluate each position once: posEvals[i] = eval before move i, posEvals[moves.length] = final position
  const posEvals: PositionEval[] = new Array(moves.length + 1);
  for (let i = 0; i < moves.length; i++) {
    posEvals[i] = await engine.evaluateFen(moves[i].fenBefore, depth);
  }
  posEvals[moves.length] = await engine.evaluateFen(moves[moves.length - 1].fenAfter, depth);

  const isDailyOrLong = baseSeconds >= 3600;
  const zeitnotThreshold =
    baseSeconds > 0 ? Math.min(90, Math.max(20, baseSeconds * 0.15)) : 30;
  const impulsiveThreshold =
    baseSeconds > 0 ? Math.min(8, Math.max(2.5, baseSeconds * 0.01)) : 2.5;

  const analyzed: AnalyzedMove[] = moves.map((m, i) => {
    const before = posEvals[i];
    const after = posEvals[i + 1];

    const winPctBefore = winPctForColor(before.evalCp, before.mate, m.color);
    const winPctAfter = winPctForColor(after.evalCp, after.mate, m.color);
    const winPctLoss = Math.max(0, Math.round((winPctBefore - winPctAfter) * 10) / 10);
    const accuracy = m.uci === before.bestMoveUci ? 100 : moveAccuracyFromLoss(winPctLoss);

    const { classification, isMissedWin } = classifyMove({
      ply: m.ply,
      playedUci: m.uci,
      bestMoveUci: before.bestMoveUci,
      winPctBefore,
      winPctAfter,
      winPctLoss,
    });

    const isZeitnot =
      !isDailyOrLong &&
      m.clockSeconds !== null &&
      baseSeconds > 0 &&
      m.clockSeconds < zeitnotThreshold;
    const isImpulsiveBlunder =
      !isDailyOrLong &&
      (classification === 'mistake' || classification === 'blunder') &&
      !isZeitnot &&
      m.timeSpentSeconds !== null &&
      m.timeSpentSeconds < impulsiveThreshold;

    const bestMoveSan = uciMoveToSan(m.fenBefore, before.bestMoveUci);
    const pvSan = pvUciToSan(m.fenBefore, before.pvUci, 6);

    return {
      ply: m.ply,
      moveNumber: m.moveNumber,
      color: m.color,
      san: m.san,
      uci: m.uci,
      from: m.from,
      to: m.to,
      fenBefore: m.fenBefore,
      fenAfter: m.fenAfter,
      phase: m.phase,
      evalBeforeCp: before.evalCp,
      evalAfterCp: after.evalCp,
      mateBefore: before.mate,
      mateAfter: after.mate,
      winPctBefore: Math.round(winPctBefore * 10) / 10,
      winPctAfter: Math.round(winPctAfter * 10) / 10,
      winPctLoss,
      accuracy,
      bestMoveUci: before.bestMoveUci,
      bestMoveSan,
      pvUci: before.pvUci,
      pvSan,
      secondBestEvalCp: before.secondBestEvalCp,
      secondBestMate: before.secondBestMate,
      classification,
      isMissedWin,
      clockSeconds: m.clockSeconds,
      timeSpentSeconds: m.timeSpentSeconds,
      isZeitnot,
      isImpulsiveBlunder,
      isPlayerMove: m.color === playerColor,
    };
  });

  return analyzed;
}
