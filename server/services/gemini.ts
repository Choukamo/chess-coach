import { GoogleGenAI, type GenerateContentConfig } from '@google/genai';
import type {
  AnalyzedGameDetail,
  AnalyzedMove,
  ChatMessage,
  ChatScopeType,
  CoachingReport,
  CoachingStyle,
  CriticalMomentRef,
  GeminiModelId,
  NotationStyle,
  PuzzleItem,
  SessionComparison,
  SessionProgressFeedback,
  SessionStats,
} from '../../shared/types.js';
import { getStoredPreferences } from '../db/database.js';
import type { PreviousSessionSnapshot } from './stats.js';

const FALLBACK_MODELS: GeminiModelId[] = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
];

async function generateWithModelFallback(
  ai: GoogleGenAI,
  primaryModel: GeminiModelId,
  contents: string,
  config: GenerateContentConfig
): Promise<{ text: string; modelUsed: GeminiModelId }> {
  const candidates: GeminiModelId[] = [
    primaryModel,
    ...FALLBACK_MODELS.filter((m) => m !== primaryModel),
  ];

  let lastErr: unknown = null;
  for (const model of candidates) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config,
      });
      return { text: (response.text ?? '').trim(), modelUsed: model };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/404|NOT_FOUND|no longer available|not found/i.test(msg)) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr ?? new Error('Aucun modèle Gemini disponible.');
}

export function resolveGeminiConfig(): {
  apiKey: string | null;
  source: 'settings' | 'env' | 'none';
  model: GeminiModelId;
  coachingStyle: CoachingStyle;
  notationStyle: NotationStyle;
} {
  const prefs = getStoredPreferences();
  if (prefs.geminiApiKey.trim()) {
    return {
      apiKey: prefs.geminiApiKey.trim(),
      source: 'settings',
      model: prefs.geminiModel,
      coachingStyle: prefs.coachingStyle,
      notationStyle: prefs.notationStyle,
    };
  }
  const envKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (envKey) {
    return {
      apiKey: envKey,
      source: 'env',
      model: prefs.geminiModel,
      coachingStyle: prefs.coachingStyle,
      notationStyle: prefs.notationStyle,
    };
  }
  return {
    apiKey: null,
    source: 'none',
    model: prefs.geminiModel,
    coachingStyle: prefs.coachingStyle,
    notationStyle: prefs.notationStyle,
  };
}

export function sanToFrenchNotation(san: string): string {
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

const PIECE_NAMES_FR: Record<string, string> = {
  K: 'Roi',
  Q: 'Dame',
  R: 'Tour',
  B: 'Fou',
  N: 'Cavalier',
};

export function sanToPlainFrench(san: string): string {
  if (!san) return san;
  const clean = san.trim();
  const suffixChar = clean.endsWith('#') ? '#' : clean.endsWith('+') ? '+' : '';
  const suffixText =
    suffixChar === '#' ? ' (mat)' : suffixChar === '+' ? ' (échec)' : '';
  const core = suffixChar ? clean.slice(0, -1) : clean;

  if (core === 'O-O-O') return `Grand roque${suffixText}`;
  if (core === 'O-O') return `Petit roque${suffixText}`;

  const pieceMatch = core.match(
    /^([KQRBN])([a-h]?[1-8]?)(x?)([a-h][1-8])(?:=([QRBN]))?$/
  );
  if (pieceMatch) {
    const [, piece, disamb, cap, target] = pieceMatch;
    const name = PIECE_NAMES_FR[piece] ?? piece;
    const disambTxt = disamb ? ` (${disamb})` : '';
    const action = cap ? ' prend en ' : ' en ';
    return `${name}${disambTxt}${action}${target}${suffixText}`;
  }

  const pawnMatch = core.match(/^([a-h])(?:x([a-h][1-8])|([1-8]))(?:=([QRBN]))?$/);
  if (pawnMatch) {
    const [, file, capTarget, rank, promo] = pawnMatch;
    const target = capTarget ?? `${file}${rank}`;
    const promoTxt = promo ? ` (${PIECE_NAMES_FR[promo] ?? promo})` : '';
    if (capTarget) {
      return `Pion ${file} prend en ${target}${promoTxt}${suffixText}`;
    }
    return `Pion en ${target}${promoTxt}${suffixText}`;
  }

  return clean;
}

function formatMoveForPrompt(san: string, notationStyle: NotationStyle): string {
  if (notationStyle === 'plain_french') return sanToPlainFrench(san);
  return notationStyle === 'french' ? sanToFrenchNotation(san) : san;
}

function describeEloBracket(avgElo: number): string {
  if (avgElo < 700) {
    return `Niveau débutant (~${avgElo} Elo) : privilégie la sécurité des pièces (ne rien laisser en prise), le développement rapide, le roque et la détection des menaces directes.`;
  }
  if (avgElo < 1150) {
    return `Niveau intermédiaire débutant (~${avgElo} Elo) : insiste sur le contrôle du centre, les doubles attaques / clouages simples, la vérification des prises adverses et la gestion du temps en blitz/rapide.`;
  }
  if (avgElo < 1550) {
    return `Niveau club (~${avgElo} Elo) : travaille la précision tactique sur 2-3 coups, les plans de milieu de jeu, la conversion des avantages matériels et la technique de finale.`;
  }
  return `Niveau avancé (~${avgElo} Elo) : analyse les nuances positionnelles, le jeu dynamique, l'initiative, le calcul concret et la gestion fine de la pendule.`;
}

function buildCoachingToneInstruction(
  style: CoachingStyle,
  notationStyle: NotationStyle,
  avgElo: number
): string {
  const toneDesc =
    style === 'direct'
      ? 'Ton direct et très court : va droit au but en 1 à 2 phrases simples.'
      : style === 'concis'
        ? 'Ton ultra-concis : phrases très courtes, zéro blabla.'
        : 'Ton bienveillant, très court et facile à lire pour un débutant (2 phrases max par point).';

  const notationDesc =
    notationStyle === 'plain_french'
      ? 'NOM DES PIÈCES EN FRANÇAIS OBLIGATOIRE : n’utilise JAMAIS les codes de notation (pas de Nf3, Qd2, Bb5, Rxf2, O-O, Cf3, Dd2). Écris toujours en français naturel : « Dame en d2 », « Fou en b5 », « Cavalier en f3 », « Tour prend en f2 », « Pion en e4 », « Petit roque ».'
      : notationStyle === 'french'
        ? 'Utilise la notation française en nommant aussi la pièce (ex. « Cavalier en f3 (Cf3) »).'
        : 'Utilise la notation Chess.com en nommant aussi la pièce en français (ex. « Cavalier en f3 (Nf3) »).';

  return [
    'Tu es un coach d’échecs francophone qui parle simplement et très brièvement à un débutant.',
    toneDesc,
    notationDesc,
    describeEloBracket(avgElo),
    'BRIÈVETÉ ET LANGAGE SIMPLE : pas de longs paragraphes, pas de jargon (« centipions », « Win% », « MultiPV », « ply »). Dis simplement si le coup est mauvais et pourquoi en 2 phrases courtes.',
    'RÈGLE ANTI-HALLUCINATION : base uniquement ton analyse sur les coups, variantes et stats fournis dans le contexte.',
  ].join('\n');
}

function formatEvalText(cp: number, mate: number | null): string {
  if (mate !== null) {
    return mate > 0 ? `+M${Math.abs(mate)}` : `-M${Math.abs(mate)}`;
  }
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function cleanJsonResponse(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

function mapGeminiError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|API key not valid|401|403/i.test(msg)) {
    return new Error(
      'Clé API Gemini invalide ou refusée. Vérifiez votre clé dans Réglages ou dans le fichier .env.'
    );
  }
  if (/429|quota|RESOURCE_EXHAUSTED/i.test(msg)) {
    return new Error(
      'Quota de l’API Gemini atteint temporairement (429). Patientez une minute ou passez sur Gemini 3.5 Flash-Lite.'
    );
  }
  return new Error(`Erreur Gemini : ${msg}`);
}

export async function generateSessionReport(params: {
  username: string;
  stats: SessionStats;
  games: AnalyzedGameDetail[];
  previousSessions?: PreviousSessionSnapshot[];
  comparison?: SessionComparison | null;
}): Promise<{ report: CoachingReport; modelUsed: string }> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error(
      'Aucune clé API Gemini configurée. Ajoutez votre clé Google AI Studio dans Réglages ou dans .env.'
    );
  }

  const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
  const systemInstruction = buildCoachingToneInstruction(
    cfg.coachingStyle,
    cfg.notationStyle,
    params.stats.avgElo
  );

  const hasHistory = Boolean(params.previousSessions && params.previousSessions.length > 0);
  const compactPayload: Record<string, unknown> = {
    joueur: params.username,
    eloMoyen: params.stats.avgElo,
    bilanParties: {
      total: params.stats.totalGames,
      victoires: params.stats.wins,
      nulles: params.stats.draws,
      defaites: params.stats.losses,
      precisionMoyenne: params.stats.avgAccuracy,
      gaffesParPartie: params.stats.avgBlundersPerGame,
      erreursParPartie: params.stats.avgMistakesPerGame,
    },
    gestionTemps: params.stats.timeStats,
    topOuvertures: params.stats.openings.slice(0, 4),
    momentsCritiques: params.stats.criticalMoments.slice(0, 10).map((m: CriticalMomentRef) => ({
      refKey: `${m.gameId}:${m.ply}`,
      gameId: m.gameId,
      ply: m.ply,
      adversaire: m.opponentUsername,
      couleurJoueur: m.playerColor === 'w' ? 'Blancs' : 'Noirs',
      coup: `Coup ${m.moveNumber} : ${formatMoveForPrompt(m.playedSan, cfg.notationStyle)}`,
      meilleurCoup: formatMoveForPrompt(m.bestSan, cfg.notationStyle),
      suiteStockfish: m.pvSan.slice(0, 3).map((s) => formatMoveForPrompt(s, cfg.notationStyle)).join(' puis '),
      phase: m.phase,
      type: m.isMissedWin ? 'gain_manque' : m.classification,
      evalAvant: formatEvalText(m.evalBeforeCp, m.mateBefore),
      evalApres: formatEvalText(m.evalAfterCp, m.mateAfter),
      tempsPasseSec: m.timeSpentSeconds,
      gaffeImpulsive: m.isImpulsiveBlunder,
    })),
  };

  if (hasHistory && params.previousSessions) {
    compactPayload.historiquePrecedent = {
      sessionsPrecedentes: params.previousSessions.slice(0, 3).map((s) => ({
        date: new Date(s.createdAt).toLocaleDateString('fr-FR', {
          day: '2-digit',
          month: 'short',
        }),
        nbParties: s.gameCount,
        eloMoyen: s.avgElo,
        precisionMoyenne: s.stats.avgAccuracy,
        gaffesParPartie: s.stats.avgBlundersPerGame,
        erreursParPartie: s.stats.avgMistakesPerGame,
        precisionOuverture: s.stats.phaseStats.opening.accuracy,
        precisionMilieu: s.stats.phaseStats.middlegame.accuracy,
        precisionFinale: s.stats.phaseStats.endgame.accuracy,
        gaffesImpulsives: s.stats.timeStats.impulsiveBlunders,
        erreursTemps: s.stats.timeStats.zeitnotErrors,
        defautsPrecedents: (s.report?.recurringWeaknesses ?? []).slice(0, 3).map((w) => ({
          titre: w.title,
          conseil: w.actionableTip,
        })),
        pointsFortsPrecedents: (s.report?.strengths ?? []).slice(0, 3),
      })),
      comparaisonAvecDerniereAnalyse: params.comparison
        ? {
            nouvellesParties: params.comparison.newGamesCount,
            deltas: params.comparison.deltas,
            ameliorationsConstatees: params.comparison.autoImproved,
            problemesPersistants: params.comparison.autoStillPresent,
          }
        : null,
    };
  }

  const progressSchemaSection = hasHistory
    ? `,
  "progressSinceLast": {
    "headline": "1 à 2 phrases courtes comparant directement cette nouvelle série aux analyses précédentes (ex : 'Tu fais moins de gaffes qu’avant, mais tu joues encore trop vite en milieu de jeu.')",
    "improved": ["1 à 3 points précis où tu t'es amélioré par rapport à avant (1 phrase courte chacun)"],
    "stillToWorkOn": ["1 à 3 défauts d'avant qui sont encore présents (1 phrase courte chacun)"],
    "newWatchouts": ["0 à 2 nouveaux points à surveiller s'il y en a, sinon []"]
  }`
    : '';

  const historyConstraint = hasHistory
    ? " Comme historiquePrecedent est fourni, compare honnêtement avec les analyses précédentes (si nouvellesParties vaut 0, précise clairement que ce sont les mêmes parties réanalysées sans inventer de progrès). N'utilise jamais de codes SAN (Nf3, Qd2…), uniquement des noms de pièces en français."
    : '';

  const prompt = `Analyse ces ${params.stats.totalGames} parties de ${params.username} et réponds de manière TRÈS COURTE, SIMPLE ET DIRECTE au format JSON strict.

Données :
${JSON.stringify(compactPayload, null, 2)}

Schéma JSON exact attendu (respecte des phrases très courtes) :
{
  "summary": "2 à 3 phrases courtes max : constat simple + priorité #1 pour progresser",
  "strengths": ["2 points forts très courts (1 phrase chacun)"],
  "recurringWeaknesses": [
    {
      "title": "Nom simple du problème (ex: Pièces laissées en prise)",
      "severity": "high" | "medium" | "low",
      "frequency": "ex: 4 fois",
      "explanation": "1 phrase courte et simple sur l'erreur",
      "actionableTip": "1 réflexe simple en 1 phrase",
      "exampleRefs": [
        { "gameId": "...", "ply": 24, "label": "vs adversaire — coup 12" }
      ]
    }
  ],
  "phaseAnalysis": {
    "opening": "1 phrase courte sur le début de partie",
    "middlegame": "1 phrase courte sur le milieu de partie",
    "endgame": "1 phrase courte sur les fins de partie"
  },
  "timeManagementFeedback": "1 à 2 phrases courtes sur la gestion du temps",
  "openingRecommendations": [
    {
      "openingName": "Nom de l'ouverture",
      "verdict": "1 phrase courte",
      "suggestion": "1 conseil court"
    }
  ],
  "trainingPlan": [
    {
      "priority": 1,
      "title": "Conseil prioritaire court",
      "description": "1 phrase courte",
      "frequency": "ex: Avant chaque partie"
    }
  ],
  "keyMomentExplanations": {
    "GAME_ID:PLY": "2 phrases courtes max : ex 'Non, jouer Pion en c2 laisse ta Tour sans défense. Mieux valait Tour prend en f2.'"
  }${progressSchemaSection}
}

Contraintes : maximum 3 éléments dans recurringWeaknesses et 3 dans trainingPlan. Utilise uniquement des couples (gameId, ply) présents dans momentsCritiques.${historyConstraint}`;

  try {
    const { text, modelUsed } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
      responseMimeType: 'application/json',
    });

    const parsed = JSON.parse(cleanJsonResponse(text)) as Partial<CoachingReport>;

    const rawProgress = parsed.progressSinceLast;
    const progressSinceLast: SessionProgressFeedback | null =
      rawProgress &&
      typeof rawProgress === 'object' &&
      typeof rawProgress.headline === 'string'
        ? {
            headline: rawProgress.headline.trim(),
            improved: Array.isArray(rawProgress.improved)
              ? rawProgress.improved
                  .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                  .slice(0, 3)
              : [],
            stillToWorkOn: Array.isArray(rawProgress.stillToWorkOn)
              ? rawProgress.stillToWorkOn
                  .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                  .slice(0, 3)
              : [],
            newWatchouts: Array.isArray(rawProgress.newWatchouts)
              ? rawProgress.newWatchouts
                  .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                  .slice(0, 2)
              : [],
          }
        : null;

    const report: CoachingReport = {
      summary: parsed.summary ?? 'Bilan généré.',
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 3) : [],
      recurringWeaknesses: Array.isArray(parsed.recurringWeaknesses)
        ? parsed.recurringWeaknesses.slice(0, 3)
        : [],
      phaseAnalysis: parsed.phaseAnalysis ?? {
        opening: 'Données insuffisantes.',
        middlegame: 'Données insuffisantes.',
        endgame: 'Données insuffisantes.',
      },
      timeManagementFeedback: parsed.timeManagementFeedback ?? '',
      openingRecommendations: Array.isArray(parsed.openingRecommendations)
        ? parsed.openingRecommendations
        : [],
      trainingPlan: Array.isArray(parsed.trainingPlan) ? parsed.trainingPlan.slice(0, 3) : [],
      keyMomentExplanations:
        parsed.keyMomentExplanations && typeof parsed.keyMomentExplanations === 'object'
          ? parsed.keyMomentExplanations
          : {},
      progressSinceLast,
      generatedAt: Date.now(),
      modelUsed,
      coachingStyle: cfg.coachingStyle,
    };

    return { report, modelUsed };
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function explainMoveWithGemini(params: {
  game: AnalyzedGameDetail;
  move: AnalyzedMove;
}): Promise<string> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error('Clé API Gemini non configurée.');
  }

  const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
  const systemInstruction = buildCoachingToneInstruction(
    cfg.coachingStyle,
    cfg.notationStyle,
    params.game.playerElo
  );

  const played = formatMoveForPrompt(params.move.san, cfg.notationStyle);
  const best = formatMoveForPrompt(params.move.bestMoveSan, cfg.notationStyle);
  const pv = params.move.pvSan.slice(0, 3).map((s) => formatMoveForPrompt(s, cfg.notationStyle)).join(' puis ');

  const prompt = `Partie contre ${params.game.opponentUsername} (${params.game.playerElo} Elo).
Position FEN avant le coup : ${params.move.fenBefore}
Camp du joueur : ${params.move.color === 'w' ? 'Blancs' : 'Noirs'}
Coup ${params.move.moveNumber} joué : ${played} (erreur : ${params.move.classification})
Avantage avant -> après : ${formatEvalText(params.move.evalBeforeCp, params.move.mateBefore)} -> ${formatEvalText(params.move.evalAfterCp, params.move.mateAfter)}
Meilleur coup conseillé : ${best} (suite : ${pv})

Réponds en 2 à 3 PHRASES COURTES MAXIMUM, très simples pour un débutant :
Dis pourquoi « ${played} » n'est pas bon, et pourquoi « ${best} » était mieux.`;

  try {
    const { text } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function explainPuzzleWithGemini(puzzle: PuzzleItem, playerElo = 1000): Promise<string> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error('Clé API Gemini non configurée.');
  }

  const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
  const systemInstruction = buildCoachingToneInstruction(
    cfg.coachingStyle,
    cfg.notationStyle,
    playerElo
  );

  const played = formatMoveForPrompt(puzzle.playedMoveSan, cfg.notationStyle);
  const best = formatMoveForPrompt(puzzle.bestMoveSan, cfg.notationStyle);
  const pv = puzzle.pvSan.slice(0, 3).map((s) => formatMoveForPrompt(s, cfg.notationStyle)).join(' puis ');

  const prompt = `FEN : ${puzzle.fen}
Trait aux : ${puzzle.playerColor === 'w' ? 'Blancs' : 'Noirs'}
En partie, le joueur a joué : ${played}.
Meilleur coup : ${best} (suite : ${pv}).

Explique en 2 phrases courtes et simples pourquoi ${best} est meilleur que ${played}.`;

  try {
    const { text } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}

const PUZZLE_THEME_FR: Record<string, string> = {
  hanging_piece: 'Pièce laissée en prise',
  missed_tactic: 'Tactique manquée',
  king_safety: 'Sécurité du roi',
  endgame: 'Finale',
  opening_error: 'Erreur d’ouverture',
  time_trouble: 'Pression du temps',
};

const PHASE_FR: Record<string, string> = {
  opening: 'ouverture',
  middlegame: 'milieu de jeu',
  endgame: 'finale',
};

export function buildCoachProfileContext(params: {
  username?: string;
  games: AnalyzedGameDetail[];
  stats: SessionStats;
  latestReport?: CoachingReport | null;
  puzzles: PuzzleItem[];
  notationStyle: NotationStyle;
  recentSessions?: PreviousSessionSnapshot[];
  latestComparison?: SessionComparison | null;
}): { contextText: string; playerElo: number } {
  if (params.games.length === 0) {
    return {
      playerElo: 900,
      contextText:
        "PROFIL JOUEUR : Aucune partie Chess.com n'a encore été analysée. Donne des conseils simples, concrets et adaptés à un débutant aux échecs, et rappelle si utile qu'analyser sa dernière partie permettra des conseils encore plus précis.",
    };
  }

  const playerElo = params.stats.avgElo || params.games[0].playerElo || 1000;
  const { stats } = params;
  const parts: string[] = [];

  parts.push(`PROFIL GÉNÉRAL${params.username ? ` (${params.username})` : ''} :
- Parties récentes analysées : ${stats.totalGames} (Elo moyen : ${playerElo})
- Résultats : ${stats.wins}V / ${stats.draws}N / ${stats.losses}D (${stats.winRate}% victoires)
- Précision moyenne : ${stats.avgAccuracy}% (Blancs : ${stats.colorStats.white.avgAccuracy ?? 'N/A'}%, Noirs : ${stats.colorStats.black.avgAccuracy ?? 'N/A'}%)
- Erreurs moyennes / partie : ${stats.avgBlundersPerGame} gaffes, ${stats.avgMistakesPerGame} erreurs, ${stats.avgInaccuraciesPerGame} imprécisions, ${stats.totalMissedWins} gains manqués au total`);

  parts.push(`PRÉCISION PAR PHASE :
- Ouverture : ${stats.phaseStats.opening.accuracy ?? 'N/A'}% (${stats.phaseStats.opening.blunders} gaffes)
- Milieu de jeu : ${stats.phaseStats.middlegame.accuracy ?? 'N/A'}% (${stats.phaseStats.middlegame.blunders} gaffes)
- Finale : ${stats.phaseStats.endgame.accuracy ?? 'N/A'}% (${stats.phaseStats.endgame.blunders} gaffes)`);

  parts.push(`GESTION DU TEMPS :
- Gaffes jouées trop vite (< 4s) : ${stats.timeStats.impulsiveBlunders}
- Erreurs en manque de temps : ${stats.timeStats.zeitnotErrors}
- Défaites au temps : ${stats.timeStats.timeoutLosses}
- Temps moyen par coup : ${stats.timeStats.avgTimePerMove ?? 'N/A'}s`);

  if (stats.openings.length > 0) {
    const openingsLines = stats.openings
      .slice(0, 5)
      .map(
        (op) =>
          `- ${op.openingName} : ${op.games} partie(s), ${op.wins}V/${op.draws}N/${op.losses}D, ${op.avgAccuracy}% précision`
      );
    parts.push(`OUVERTURES LES PLUS JOUÉES :\n${openingsLines.join('\n')}`);
  }

  if (params.puzzles.length > 0) {
    const themeCounts = new Map<string, number>();
    let solved = 0;
    for (const p of params.puzzles) {
      themeCounts.set(p.theme, (themeCounts.get(p.theme) ?? 0) + 1);
      if (p.status === 'solved') solved++;
    }
    const topThemes = Array.from(themeCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([theme, cnt]) => `- ${PUZZLE_THEME_FR[theme] ?? theme} : ${cnt} fois`);
    parts.push(
      `THÈMES D'ERREURS RÉCURRENTS (PUZZLES) : ${solved}/${params.puzzles.length} réussis\n${topThemes.join('\n')}`
    );
  }

  const recentGamesLines = params.games.slice(0, 5).map((g) => {
    const date = new Date(g.endTime * 1000).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
    });
    const color = g.playerColor === 'w' ? 'Blancs' : 'Noirs';
    const outcome =
      g.playerOutcome === 'win'
        ? 'victoire'
        : g.playerOutcome === 'loss'
          ? 'défaite'
          : 'nulle';
    return `- ${date} (${color}) vs ${g.opponentUsername} : ${outcome}, ${g.openingName}, ${g.playerAccuracy}% précision (${g.blunders} gaffes, ${g.mistakes} erreurs)`;
  });
  parts.push(`5 DERNIÈRES PARTIES :\n${recentGamesLines.join('\n')}`);

  if (stats.criticalMoments.length > 0) {
    const momentLines = stats.criticalMoments.slice(0, 6).map((m) => {
      const played = formatMoveForPrompt(m.playedSan, params.notationStyle);
      const best = formatMoveForPrompt(m.bestSan, params.notationStyle);
      const phase = PHASE_FR[m.phase] ?? m.phase;
      const errType = m.isMissedWin
        ? 'gain manqué'
        : m.classification === 'blunder'
          ? 'gaffe'
          : 'erreur';
      const quickNote =
        m.timeSpentSeconds !== null && m.timeSpentSeconds <= 4
          ? ` (joué en ${m.timeSpentSeconds}s)`
          : '';
      return `- vs ${m.opponentUsername}, coup ${m.moveNumber} (${phase}) : ${errType}${quickNote}, joué ${played} au lieu de ${best}`;
    });
    parts.push(`EXEMPLES CONCRETS D'ERREURS RÉCENTES :\n${momentLines.join('\n')}`);
  }

  if (params.latestReport) {
    const rep = params.latestReport;
    const weaknessesText = rep.recurringWeaknesses
      .slice(0, 3)
      .map((w) => `- ${w.title} : ${w.actionableTip}`)
      .join('\n');
    const strengthsText = rep.strengths
      .slice(0, 3)
      .map((s) => `- ${s}`)
      .join('\n');
    parts.push(
      `DERNIER BILAN DU COACH :\nRésumé : ${rep.summary}${
        weaknessesText ? `\nDéfauts repérés :\n${weaknessesText}` : ''
      }${strengthsText ? `\nPoints forts :\n${strengthsText}` : ''}`
    );
  }

  if (params.recentSessions && params.recentSessions.length >= 2) {
    const ordered = [...params.recentSessions.slice(0, 4)].reverse();
    const timelineLines = ordered.map((s) => {
      const date = new Date(s.createdAt).toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: 'short',
      });
      const weaknesses = (s.report?.recurringWeaknesses ?? [])
        .slice(0, 2)
        .map((w) => w.title)
        .join(', ');
      return `- ${date} (${s.gameCount} parties) : Elo ${s.avgElo}, ${s.stats.avgAccuracy}% précision, ${s.stats.avgBlundersPerGame} gaffes/partie, ${s.stats.wins}V/${s.stats.draws}N/${s.stats.losses}D${
        weaknesses ? ` | défauts : ${weaknesses}` : ''
      }`;
    });

    let evolutionBlock = `ÉVOLUTION SUR TES DERNIÈRES ANALYSES (DU PLUS ANCIEN AU PLUS RÉCENT) :\n${timelineLines.join('\n')}`;

    if (params.latestComparison) {
      const cmp = params.latestComparison;
      const fmtDelta = (v: number, suffix = '') => `${v > 0 ? '+' : ''}${v}${suffix}`;
      evolutionBlock += `\nComparaison directe avec l'analyse précédente (${cmp.newGamesCount} nouvelle(s) partie(s)) : Précision ${fmtDelta(cmp.deltas.accuracy, '%')}, Gaffes/partie ${fmtDelta(cmp.deltas.blundersPerGame)}, Elo ${fmtDelta(cmp.deltas.elo)}`;

      const improvedItems = params.latestReport?.progressSinceLast?.improved?.length
        ? params.latestReport.progressSinceLast.improved
        : cmp.autoImproved;
      const stillItems = params.latestReport?.progressSinceLast?.stillToWorkOn?.length
        ? params.latestReport.progressSinceLast.stillToWorkOn
        : cmp.autoStillPresent;

      if (improvedItems.length > 0) {
        evolutionBlock += `\nAméliorations repérées : ${improvedItems.join(' ; ')}`;
      }
      if (stillItems.length > 0) {
        evolutionBlock += `\nPoints encore à corriger : ${stillItems.join(' ; ')}`;
      }
    }

    parts.push(evolutionBlock);
  }

  return { contextText: parts.join('\n\n'), playerElo };
}

export async function chatWithCoachGemini(params: {
  scopeType: ChatScopeType;
  game?: AnalyzedGameDetail;
  ply?: number | null;
  sessionSummaryContext?: string;
  coachProfileContext?: string;
  playerElo?: number;
  history: ChatMessage[];
  userMessage: string;
}): Promise<string> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error(
      'Aucune clé API Gemini configurée. Renseignez votre clé dans Réglages pour discuter avec le coach.'
    );
  }

  const elo = params.game?.playerElo ?? params.playerElo ?? 1100;
  const ai = new GoogleGenAI({ apiKey: cfg.apiKey });
  const systemInstruction = buildCoachingToneInstruction(
    cfg.coachingStyle,
    cfg.notationStyle,
    elo
  );

  let contextBlock = '';
  if (params.scopeType === 'game' && params.game) {
    const g = params.game;
    const targetPly = params.ply ?? 0;
    const currentMove =
      targetPly > 0 ? g.moves.find((m) => m.ply === targetPly) ?? null : null;
    const recentMoves = g.moves
      .slice(Math.max(0, targetPly - 8), targetPly + 2)
      .map(
        (m) =>
          `${m.moveNumber}${m.color === 'w' ? '.' : '...'}${formatMoveForPrompt(m.san, cfg.notationStyle)} [${formatEvalText(m.evalAfterCp, m.mateAfter)}]`
      )
      .join(' ');

    const blundersSummary = g.moves
      .filter((m) => m.isPlayerMove && (m.classification === 'blunder' || m.classification === 'mistake'))
      .slice(0, 6)
      .map(
        (m) =>
          `Coup ${m.moveNumber}${m.color === 'w' ? '.' : '...'}${formatMoveForPrompt(m.san, cfg.notationStyle)} (${m.classification}, meilleur: ${formatMoveForPrompt(m.bestMoveSan, cfg.notationStyle)})`
      )
      .join('; ');

    contextBlock = `CONTEXTE PARTIE :
- Joueur (${g.playerColor === 'w' ? 'Blancs' : 'Noirs'}, ${g.playerElo} Elo) vs ${g.opponentUsername} (${g.opponentElo} Elo)
- Cadence : ${g.timeControl}, Résultat : ${g.playerOutcome} (${g.termination})
- Ouverture : ${g.openingName} (${g.eco})
- Précision joueur : ${g.playerAccuracy}% (${g.blunders} gaffes, ${g.mistakes} erreurs)
- Moments clés de la partie : ${blundersSummary || 'Aucun'}
${
  currentMove
    ? `- POSITION ACTUELLEMENT AFFICHÉE (après coup ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'} ${formatMoveForPrompt(currentMove.san, cfg.notationStyle)}) :
  * FEN avant le coup : ${currentMove.fenBefore}
  * FEN après le coup : ${currentMove.fenAfter}
  * Avantage avant -> après : ${formatEvalText(currentMove.evalBeforeCp, currentMove.mateBefore)} -> ${formatEvalText(currentMove.evalAfterCp, currentMove.mateAfter)}
  * Meilleur coup conseillé sur cette position : ${formatMoveForPrompt(currentMove.bestMoveSan, cfg.notationStyle)} (suite : ${currentMove.pvSan.map((s) => formatMoveForPrompt(s, cfg.notationStyle)).join(' ')})
  * Horloge : ${currentMove.clockSeconds ?? 'N/A'}s (temps passé : ${currentMove.timeSpentSeconds ?? 'N/A'}s)`
    : '- Position affichée : position de départ'
}
- Coups autour de la position : ${recentMoves || 'Début de partie'}`;
  } else if (params.scopeType === 'coach' && params.coachProfileContext) {
    contextBlock = params.coachProfileContext;
  } else if (params.sessionSummaryContext) {
    contextBlock = `CONTEXTE SESSION MULTI-PARTIES :\n${params.sessionSummaryContext}`;
  }

  const historyText = params.history
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'Joueur' : 'Coach'}: ${m.content}`)
    .join('\n');

  const answerInstruction =
    params.scopeType === 'coach'
      ? "Réponds en français de façon claire, concrète et personnalisée en te basant sur les dernières parties et la manière de jouer du joueur ci-dessus. Donne des conseils et astuces précis pour corriger ses problèmes (maximum 4 à 5 phrases courtes ou 3 puces très courtes), sans jargon compliqué et sans inventer de statistiques qui contredisent les données ci-dessus. Si plusieurs analyses existent dans l'historique, n'hésite pas à mentionner concrètement ce qui s'est amélioré et ce qui reste à corriger par rapport à avant."
      : 'Réponds en français en 2 à 3 phrases courtes maximum, très simples pour un débutant (sans jargon technique et sans inventer de coups qui contredisent les données ci-dessus).';

  const fullPrompt = `${contextBlock}

${historyText ? `HISTORIQUE CONVERSATION :\n${historyText}\n` : ''}QUESTION DU JOUEUR :
${params.userMessage}

${answerInstruction}`;

  try {
    const { text } = await generateWithModelFallback(ai, cfg.model, fullPrompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}
