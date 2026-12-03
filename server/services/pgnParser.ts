import { Chess } from 'chess.js';
import type { GamePhase } from '../../shared/types.js';

export interface ParsedMove {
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
  clockSeconds: number | null;
  timeSpentSeconds: number | null;
}

export interface ParsedPgnResult {
  moves: ParsedMove[];
  termination: string;
  resultText: string;
}

export function parseClockToSeconds(clockStr: string): number | null {
  const match = clockStr.trim().match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  const secs = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(mins) || !Number.isFinite(secs)) {
    return null;
  }
  return Math.round((hours * 3600 + mins * 60 + secs) * 10) / 10;
}

/**
 * Sequential parser for PGN movetext clocks {[%clk H:MM:SS.d]}.
 * Avoids chess.js getComments() which keys by FEN and collides on repeated positions!
 */
export function extractSequentialClocks(pgn: string): Array<number | null> {
  // Remove header lines like [Event "..."]
  const body = pgn
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('['))
    .join(' ');

  // Strip nested parenthetical variations (...) while preserving {...} comments
  let cleaned = '';
  let parenDepth = 0;
  let inBrace = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '{') {
      inBrace = true;
      if (parenDepth === 0) cleaned += ch;
      continue;
    }
    if (ch === '}') {
      inBrace = false;
      if (parenDepth === 0) cleaned += ch;
      continue;
    }
    if (!inBrace) {
      if (ch === '(') {
        parenDepth++;
        continue;
      }
      if (ch === ')' && parenDepth > 0) {
        parenDepth--;
        continue;
      }
    }
    if (parenDepth === 0) {
      cleaned += ch;
    }
  }

  // Tokenize main line into comments and SAN/move-number tokens
  const clocks: Array<number | null> = [];
  let i = 0;
  let moveIndex = -1;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '{') {
      const end = cleaned.indexOf('}', i + 1);
      const comment = end === -1 ? cleaned.slice(i + 1) : cleaned.slice(i + 1, end);
      const clkMatch = comment.match(/\[%clk\s+([^\]]+)\]/);
      if (clkMatch && moveIndex >= 0) {
        clocks[moveIndex] = parseClockToSeconds(clkMatch[1]);
      }
      i = end === -1 ? cleaned.length : end + 1;
      continue;
    }

    if (ch === ';') {
      // Line comment
      const nl = cleaned.indexOf('\n', i + 1);
      i = nl === -1 ? cleaned.length : nl + 1;
      continue;
    }

    // Read token until whitespace or '{'
    let j = i;
    while (j < cleaned.length && !/\s/.test(cleaned[j]) && cleaned[j] !== '{') {
      j++;
    }
    const token = cleaned.slice(i, j);
    i = j;

    // Skip move numbers (e.g. "1.", "1...", "12.") and NAGs ($1) and game results
    if (
      /^\d+\.+$/.test(token) ||
      /^\$\d+$/.test(token) ||
      token === '1-0' ||
      token === '0-1' ||
      token === '1/2-1/2' ||
      token === '*'
    ) {
      continue;
    }

    // Actual move token
    moveIndex++;
    clocks[moveIndex] = null;
  }

  return clocks;
}

export function detectGamePhase(fen: string, ply: number): GamePhase {
  const boardPart = fen.split(' ')[0] ?? '';
  let whiteNonPawnMaterial = 0;
  let blackNonPawnMaterial = 0;

  for (const ch of boardPart) {
    switch (ch) {
      case 'Q':
        whiteNonPawnMaterial += 9;
        break;
      case 'R':
        whiteNonPawnMaterial += 5;
        break;
      case 'B':
      case 'N':
        whiteNonPawnMaterial += 3;
        break;
      case 'q':
        blackNonPawnMaterial += 9;
        break;
      case 'r':
        blackNonPawnMaterial += 5;
        break;
      case 'b':
      case 'n':
        blackNonPawnMaterial += 3;
        break;
    }
  }

  const totalNonPawn = whiteNonPawnMaterial + blackNonPawnMaterial;
  // Endgame when both sides have <= 13 non-pawn material (e.g. R+B+N or Q+N vs Q+B)
  // or total non-pawn material <= 24 (e.g., queens off + minor pieces traded)
  if (
    totalNonPawn <= 24 ||
    (whiteNonPawnMaterial <= 13 && blackNonPawnMaterial <= 13)
  ) {
    return 'endgame';
  }

  if (ply <= 18) {
    return 'opening';
  }

  return 'middlegame';
}

export function parsePgnGame(
  pgn: string,
  baseSeconds: number,
  incrementSeconds: number
): ParsedPgnResult {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const headers = chess.getHeaders();
  const verboseMoves = chess.history({ verbose: true });
  const sequentialClocks = extractSequentialClocks(pgn);

  const replay = new Chess();
  const initialFen = headers.FEN;
  if (initialFen) {
    replay.load(initialFen);
  }

  let prevWhiteClock: number | null = baseSeconds > 0 ? baseSeconds : null;
  let prevBlackClock: number | null = baseSeconds > 0 ? baseSeconds : null;

  const moves: ParsedMove[] = verboseMoves.map((m, idx) => {
    const ply = idx + 1;
    const fenBefore = replay.fen();
    const moveObj = replay.move(m.san);
    const fenAfter = replay.fen();
    const uci = `${moveObj.from}${moveObj.to}${moveObj.promotion ?? ''}`;
    const clockSeconds = sequentialClocks[idx] ?? null;

    let timeSpentSeconds: number | null = null;
    if (clockSeconds !== null && baseSeconds > 0) {
      if (m.color === 'w') {
        if (prevWhiteClock !== null) {
          // On move 1, players typically start at baseSeconds (or baseSeconds + increment on some servers)
          const rawSpent =
            ply <= 2 ? prevWhiteClock - clockSeconds : prevWhiteClock + incrementSeconds - clockSeconds;
          timeSpentSeconds = Math.max(0, Math.round(rawSpent * 10) / 10);
        }
        prevWhiteClock = clockSeconds;
      } else {
        if (prevBlackClock !== null) {
          const rawSpent =
            ply <= 2 ? prevBlackClock - clockSeconds : prevBlackClock + incrementSeconds - clockSeconds;
          timeSpentSeconds = Math.max(0, Math.round(rawSpent * 10) / 10);
        }
        prevBlackClock = clockSeconds;
      }
    }

    return {
      ply,
      moveNumber: Math.ceil(ply / 2),
      color: m.color,
      san: moveObj.san,
      uci,
      from: moveObj.from,
      to: moveObj.to,
      fenBefore,
      fenAfter,
      phase: detectGamePhase(fenBefore, ply),
      clockSeconds,
      timeSpentSeconds,
    };
  });

  return {
    moves,
    termination: headers.Termination ?? '',
    resultText: headers.Result ?? '*',
  };
}
