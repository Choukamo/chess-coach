import type { AnalysisFilters, ChessComProfile, PlayerOutcome } from '../../shared/types';

export interface RawChessComGame {
  url: string;
  pgn?: string;
  time_control: string;
  end_time: number;
  rated: boolean;
  time_class: string;
  rules: string;
  eco?: string;
  accuracies?: {
    white?: number;
    black?: number;
  };
  white: {
    rating: number;
    result: string;
    username: string;
  };
  black: {
    rating: number;
    result: string;
    username: string;
  };
}

export interface FilteredChessComGame {
  raw: RawChessComGame;
  playerColor: 'w' | 'b';
  playerOutcome: PlayerOutcome;
  baseSeconds: number;
  incrementSeconds: number;
  openingName: string;
  ecoCode: string;
}

async function readChessComResponse<T>(res: Response, url: string): Promise<T> {
  if (res.status === 404) {
    throw new Error('NOT_FOUND');
  }
  if (res.status === 429) {
    throw new Error(
      'Chess.com limite temporairement les requêtes (429). Réessaie dans quelques secondes.'
    );
  }
  if (!res.ok) {
    throw new Error(`Erreur Chess.com (${res.status}) lors de l'appel à ${url}`);
  }
  return (await res.json()) as T;
}

// Prefer the keyless same-origin /api/chesscom proxy on Vercel/Vite preview (avoids Cloudflare CORS blocks),
// and fall back to a direct simple GET if no proxy JSON endpoint is active.
async function fetchJson<T>(url: string): Promise<T> {
  try {
    const parsed = new URL(url);
    if (parsed.origin === 'https://api.chess.com' && parsed.pathname.startsWith('/pub/')) {
      const proxyUrl = `/api/chesscom?path=${encodeURIComponent(parsed.pathname)}`;
      const proxyRes = await fetch(proxyUrl);
      const contentType = (proxyRes.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        return await readChessComResponse<T>(proxyRes, url);
      }
    }
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message === 'NOT_FOUND' || err.message.startsWith('Chess.com limite') || err.message.startsWith('Erreur Chess.com'))
    ) {
      throw err;
    }
    // Proxy unavailable or threw a network error -> fall back to direct fetch below.
  }

  const directRes = await fetch(url);
  return await readChessComResponse<T>(directRes, url);
}

export function parseTimeControl(tc: string): {
  baseSeconds: number;
  incrementSeconds: number;
  label: string;
} {
  if (!tc) return { baseSeconds: 0, incrementSeconds: 0, label: 'Inconnu' };
  if (tc.includes('/')) {
    const [, secStr] = tc.split('/');
    const sec = Number(secStr) || 86400;
    const days = Math.round(sec / 86400);
    return { baseSeconds: sec, incrementSeconds: 0, label: `${days} j/coup` };
  }
  const [baseStr, incStr] = tc.split('+');
  const baseSeconds = Number(baseStr) || 0;
  const incrementSeconds = Number(incStr) || 0;
  const mins = Math.round((baseSeconds / 60) * 10) / 10;
  const label = incrementSeconds > 0 ? `${mins}+${incrementSeconds}` : `${mins} min`;
  return { baseSeconds, incrementSeconds, label };
}

export function parseOpeningName(
  ecoUrl?: string,
  pgn?: string
): {
  openingName: string;
  ecoCode: string;
} {
  let ecoCode = '';
  if (pgn) {
    const ecoMatch = pgn.match(/\[ECO\s+"([^"]+)"\]/);
    if (ecoMatch) ecoCode = ecoMatch[1];
  }

  let sourceUrl = ecoUrl ?? '';
  if (!sourceUrl && pgn) {
    const urlMatch = pgn.match(/\[ECOUrl\s+"([^"]+)"\]/);
    if (urlMatch) sourceUrl = urlMatch[1];
  }

  if (sourceUrl && sourceUrl.includes('/openings/')) {
    const slug = sourceUrl.split('/openings/')[1] ?? '';
    const cleaned = slug
      .replace(/\.\.\..*$/, '')
      .replace(/-\d+\..*$/, '')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) {
      return { openingName: cleaned, ecoCode };
    }
  }

  if (ecoCode) {
    return { openingName: `Ouverture ${ecoCode}`, ecoCode };
  }
  return { openingName: 'Ouverture non répertoriée', ecoCode: '' };
}

function determineOutcome(resultStr: string): PlayerOutcome {
  if (resultStr === 'win') return 'win';
  const draws = new Set([
    'agreed',
    'repetition',
    'stalemate',
    'insufficient',
    '50move',
    'timevsinsufficient',
  ]);
  if (draws.has(resultStr)) return 'draw';
  return 'loss';
}

export async function fetchBrowserPlayerProfile(
  username: string
): Promise<ChessComProfile> {
  const clean = username.trim().toLowerCase();
  if (!clean) {
    throw new Error('Veuillez saisir un pseudo Chess.com.');
  }

  let profileData: {
    username?: string;
    avatar?: string;
    title?: string;
    country?: string;
    joined?: number;
  };
  try {
    profileData = await fetchJson(
      `https://api.chess.com/pub/player/${encodeURIComponent(clean)}`
    );
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      throw new Error(`Joueur Chess.com « ${username} » introuvable.`);
    }
    throw err;
  }

  let statsData: {
    chess_blitz?: { last?: { rating?: number } };
    chess_rapid?: { last?: { rating?: number } };
    chess_bullet?: { last?: { rating?: number } };
    chess_daily?: { last?: { rating?: number } };
  } = {};
  try {
    statsData = await fetchJson(
      `https://api.chess.com/pub/player/${encodeURIComponent(clean)}/stats`
    );
  } catch {
    // Stats endpoint may be empty for brand-new accounts
  }

  return {
    username: profileData.username ?? username.trim(),
    avatar: profileData.avatar,
    title: profileData.title,
    country: profileData.country,
    joined: profileData.joined,
    ratings: {
      blitz: statsData.chess_blitz?.last?.rating ?? null,
      rapid: statsData.chess_rapid?.last?.rating ?? null,
      bullet: statsData.chess_bullet?.last?.rating ?? null,
      daily: statsData.chess_daily?.last?.rating ?? null,
    },
  };
}

function matchesTimePreset(
  game: RawChessComGame,
  baseSeconds: number,
  filters: AnalysisFilters
): boolean {
  switch (filters.timePreset) {
    case '5_and_10':
      return baseSeconds === 300 || baseSeconds === 600;
    case 'blitz_5':
      return baseSeconds === 300;
    case 'rapid_10':
      return baseSeconds === 600;
    case 'custom':
      if (filters.timeClasses && filters.timeClasses.length > 0) {
        return filters.timeClasses.includes(
          game.time_class as 'bullet' | 'blitz' | 'rapid' | 'daily'
        );
      }
      return true;
    case 'all':
    default:
      return true;
  }
}

export async function fetchBrowserFilteredGames(
  username: string,
  filters: AnalysisFilters
): Promise<FilteredChessComGame[]> {
  const clean = username.trim().toLowerCase();
  let archivesRes: { archives: string[] };
  try {
    archivesRes = await fetchJson(
      `https://api.chess.com/pub/player/${encodeURIComponent(clean)}/games/archives`
    );
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      throw new Error(`Joueur Chess.com « ${username} » introuvable.`);
    }
    throw err;
  }

  const archives = [...(archivesRes.archives ?? [])].reverse();
  if (archives.length === 0) {
    return [];
  }

  const targetCount = Math.max(1, Math.min(50, filters.count));
  const maxMonths = Math.min(archives.length, 14);
  const collected: FilteredChessComGame[] = [];

  for (let i = 0; i < maxMonths && collected.length < targetCount; i++) {
    const archiveUrl = archives[i];
    const monthly = await fetchJson<{ games?: RawChessComGame[] }>(archiveUrl);
    const games = [...(monthly.games ?? [])].sort((a, b) => b.end_time - a.end_time);

    for (const g of games) {
      if (g.rules !== 'chess' || !g.pgn || !g.url) continue;
      if (filters.ratedOnly && !g.rated) continue;

      const isWhite = g.white.username.toLowerCase() === clean;
      const isBlack = g.black.username.toLowerCase() === clean;
      if (!isWhite && !isBlack) continue;

      const playerColor: 'w' | 'b' = isWhite ? 'w' : 'b';
      if (filters.color === 'white' && playerColor !== 'w') continue;
      if (filters.color === 'black' && playerColor !== 'b') continue;

      const playerData = isWhite ? g.white : g.black;
      const playerOutcome = determineOutcome(playerData.result);
      if (filters.resultFilter !== 'all' && playerOutcome !== filters.resultFilter) continue;

      const { baseSeconds, incrementSeconds } = parseTimeControl(g.time_control);
      if (!matchesTimePreset(g, baseSeconds, filters)) continue;

      const { openingName, ecoCode } = parseOpeningName(g.eco, g.pgn);

      collected.push({
        raw: g,
        playerColor,
        playerOutcome,
        baseSeconds,
        incrementSeconds,
        openingName,
        ecoCode,
      });

      if (collected.length >= targetCount) break;
    }
  }

  return collected;
}
