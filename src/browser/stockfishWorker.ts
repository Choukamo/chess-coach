import { Chess } from 'chess.js';
import { scoreMovesFromEvals, type PositionEval } from '../../shared/evalMath';
import type { ParsedMove } from '../../shared/pgnParser';
import type { AnalyzedMove } from '../../shared/types';

export class BrowserStockfishEngine {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private lineListeners: Set<(line: string) => void> = new Set();
  private startposCache: Map<number, PositionEval> = new Map();

  private async ensureStarted(): Promise<void> {
    if (this.worker && this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker('/stockfish/stockfish-19-lite-single.js');
      } catch (err) {
        this.readyPromise = null;
        reject(
          err instanceof Error
            ? err
            : new Error("Impossible de démarrer Stockfish WASM dans le navigateur.")
        );
        return;
      }

      this.worker = worker;

      const timeout = setTimeout(() => {
        this.lineListeners.delete(initListener);
        reject(new Error("Délai dépassé lors de l'initialisation de Stockfish WASM."));
      }, 25000);

      let uciOk = false;
      const initListener = (line: string) => {
        if (line === 'uciok' && !uciOk) {
          uciOk = true;
          this.sendRaw('setoption name Hash value 32');
          this.sendRaw('setoption name MultiPV value 2');
          this.sendRaw('isready');
        } else if (line === 'readyok') {
          clearTimeout(timeout);
          this.lineListeners.delete(initListener);
          resolve();
        }
      };

      worker.onmessage = (ev: MessageEvent) => {
        const text = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
        for (const raw of text.split(/\r?\n/)) {
          const line = raw.trim();
          if (!line) continue;
          for (const listener of this.lineListeners) {
            listener(line);
          }
        }
      };

      worker.onerror = (ev) => {
        clearTimeout(timeout);
        this.worker = null;
        this.readyPromise = null;
        reject(new Error(ev.message || 'Erreur Web Worker Stockfish.'));
      };

      this.lineListeners.add(initListener);
      this.sendRaw('uci');
    });

    return this.readyPromise;
  }

  private sendRaw(cmd: string): void {
    this.worker?.postMessage(cmd);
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
        }, 10000);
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
    const chess = new Chess(fen);
    const sideToMove = chess.turn();

    if (chess.isCheckmate()) {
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
        }, 25000);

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

            let cpWhite = 0;
            let mateWhite: number | null = null;
            if (kind === 'mate') {
              mateWhite = rawVal * sign;
              cpWhite =
                mateWhite > 0
                  ? 30000 - Math.abs(rawVal) * 10
                  : -30000 + Math.abs(rawVal) * 10;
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
    if (this.worker) {
      try {
        this.sendRaw('quit');
        this.worker.terminate();
      } catch {
        // Ignore
      }
      this.worker = null;
      this.readyPromise = null;
    }
  }
}

let sharedBrowserEngine: BrowserStockfishEngine | null = null;

function getSharedBrowserStockfish(): BrowserStockfishEngine {
  if (!sharedBrowserEngine) {
    sharedBrowserEngine = new BrowserStockfishEngine();
  }
  return sharedBrowserEngine;
}

export async function analyzeMovesInBrowser(params: {
  moves: ParsedMove[];
  playerColor: 'w' | 'b';
  baseSeconds: number;
  depth: number;
  onProgress?: (evaluatedCount: number, totalCount: number) => void;
}): Promise<AnalyzedMove[]> {
  const { moves, playerColor, baseSeconds, depth, onProgress } = params;
  if (moves.length === 0) return [];

  const engine = getSharedBrowserStockfish();
  await engine.newGame();

  const totalPositions = moves.length + 1;
  const posEvals: PositionEval[] = new Array(totalPositions);
  for (let i = 0; i < moves.length; i++) {
    posEvals[i] = await engine.evaluateFen(moves[i].fenBefore, depth);
    onProgress?.(i + 1, totalPositions);
  }
  posEvals[moves.length] = await engine.evaluateFen(
    moves[moves.length - 1].fenAfter,
    depth
  );
  onProgress?.(totalPositions, totalPositions);

  return scoreMovesFromEvals({
    moves,
    posEvals,
    playerColor,
    baseSeconds,
  });
}
