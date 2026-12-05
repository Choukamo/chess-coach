import type {
  GamePhase,
  MoveClassification,
  NotationStyle,
  PlayerOutcome,
  PuzzleTheme,
} from '../../shared/types';

const PIECE_NAMES_FR: Record<string, string> = {
  K: 'Roi',
  Q: 'Dame',
  R: 'Tour',
  B: 'Fou',
  N: 'Cavalier',
};

const PROMO_SHORT_FR: Record<string, string> = {
  Q: 'D',
  R: 'T',
  B: 'F',
  N: 'C',
};

export function sanToPlainFrench(san: string, compact = false): string {
  if (!san) return san;

  const clean = san.trim();
  const suffixChar = clean.endsWith('#') ? '#' : clean.endsWith('+') ? '+' : '';
  const suffixText =
    suffixChar === '#'
      ? compact
        ? '#'
        : ' (mat)'
      : suffixChar === '+'
        ? compact
          ? '+'
          : ' (échec)'
        : '';

  const core = suffixChar ? clean.slice(0, -1) : clean;

  if (core === 'O-O-O') return `Grand roque${suffixText}`;
  if (core === 'O-O') return `Petit roque${suffixText}`;

  const pieceMatch = core.match(
    /^([KQRBN])([a-h]?[1-8]?)(x?)([a-h][1-8])(?:=([QRBN]))?$/
  );
  if (pieceMatch) {
    const [, piece, disamb, cap, target] = pieceMatch;
    const name = PIECE_NAMES_FR[piece] ?? piece;
    if (compact) {
      return cap ? `${name} × ${target}${suffixText}` : `${name} ${target}${suffixText}`;
    }
    const disambTxt = disamb ? ` (${disamb})` : '';
    const action = cap ? ' prend en ' : ' en ';
    return `${name}${disambTxt}${action}${target}${suffixText}`;
  }

  const pawnMatch = core.match(/^([a-h])(?:x([a-h][1-8])|([1-8]))(?:=([QRBN]))?$/);
  if (pawnMatch) {
    const [, file, capTarget, rank, promo] = pawnMatch;
    const target = capTarget ?? `${file}${rank}`;
    if (compact) {
      const promoTxt = promo ? `=${PROMO_SHORT_FR[promo] ?? promo}` : '';
      return capTarget
        ? `Pion × ${target}${promoTxt}${suffixText}`
        : `Pion ${target}${promoTxt}${suffixText}`;
    }
    const promoTxt = promo ? ` (${PIECE_NAMES_FR[promo] ?? promo})` : '';
    if (capTarget) {
      return `Pion ${file} prend en ${target}${promoTxt}${suffixText}`;
    }
    return `Pion en ${target}${promoTxt}${suffixText}`;
  }

  return clean;
}

export function formatSan(
  san: string,
  notationStyle: NotationStyle,
  compact = false
): string {
  if (!san) return san;
  if (notationStyle === 'plain_french') {
    return sanToPlainFrench(san, compact);
  }
  if (notationStyle === 'international') return san;
  // Convert only piece uppercase initials (start of move or after promotion '=')
  return san.replace(/^[KQRBN]|(?<==)[KQRBN]/g, (piece) => {
    switch (piece) {
      case 'K':
        return 'R';
      case 'Q':
        return 'D';
      case 'R':
        return 'T';
      case 'B':
        return 'F';
      case 'N':
        return 'C';
      default:
        return piece;
    }
  });
}

export function formatEval(cp: number, mate: number | null): string {
  if (mate !== null) {
    return mate > 0 ? `+M${Math.abs(mate)}` : `-M${Math.abs(mate)}`;
  }
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function evalToBarWhitePct(cp: number, mate: number | null): number {
  if (mate !== null) {
    return mate > 0 ? 100 : 0;
  }
  const clamped = Math.max(-900, Math.min(900, cp));
  const pct = 50 + 50 * (2 / (1 + Math.exp(-0.004 * clamped)) - 1);
  return Math.max(4, Math.min(96, pct));
}

export function formatClock(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  if (s < 20 && s % 1 !== 0) {
    const tenths = Math.floor((s % 1) * 10);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatClassificationLabel(
  c: MoveClassification,
  isMissedWin = false
): string {
  if (isMissedWin) return 'Gain manqué';
  switch (c) {
    case 'book':
      return 'Théorie';
    case 'best':
      return 'Meilleur';
    case 'good':
      return 'Bon';
    case 'inaccuracy':
      return 'Imprécision';
    case 'mistake':
      return 'Erreur';
    case 'blunder':
      return 'Gaffe';
  }
}

export function classificationBadgeClass(c: MoveClassification): string {
  switch (c) {
    case 'book':
      return 'badge badge-book';
    case 'best':
      return 'badge badge-best';
    case 'good':
      return 'badge badge-good';
    case 'inaccuracy':
      return 'badge badge-inaccuracy';
    case 'mistake':
      return 'badge badge-mistake';
    case 'blunder':
      return 'badge badge-blunder';
  }
}

export function formatPhaseLabel(phase: GamePhase): string {
  switch (phase) {
    case 'opening':
      return 'Ouverture';
    case 'middlegame':
      return 'Milieu de jeu';
    case 'endgame':
      return 'Finale';
  }
}

export function formatOutcomeLabel(outcome: PlayerOutcome): string {
  switch (outcome) {
    case 'win':
      return 'Victoire';
    case 'draw':
      return 'Nulle';
    case 'loss':
      return 'Défaite';
  }
}

export function formatPuzzleTheme(theme: PuzzleTheme): string {
  switch (theme) {
    case 'mat_manque':
      return 'Mat manqué';
    case 'gain_manque':
      return 'Gain manqué';
    case 'piece_en_prise':
      return 'Pièce en prise';
    case 'tactique':
      return 'Tactique';
    case 'finale':
      return 'Finale';
    case 'ouverture':
      return 'Ouverture';
  }
}
