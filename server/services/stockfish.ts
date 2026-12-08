import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Chess } from 'chess.js';
import {
  classifyMove,
  cpToWinPct,
  moveAccuracyFromLoss,
  pvUciToSan,
  scoreMovesFromEvals,
  uciMoveToSan,
  winPctForColor,
  type PositionEval,
} from '../../shared/evalMath.js';
import type { AnalyzedMove } from '../../shared/types.js';
import type { ParsedMove } from './pgnParser.js';

export {
  classifyMove,
  cpToWinPct,
  moveAccuracyFromLoss,
  pvUciToSan,
  uciMoveToSan,
  winPctForColor,
  type PositionEval,
};

const require = createRequire(import.meta.url);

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

  return scoreMovesFromEvals({
    moves,
    posEvals,
    playerColor,
    baseSeconds,
  });
}
