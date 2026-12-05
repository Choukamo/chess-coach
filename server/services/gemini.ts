import { GoogleGenAI, type GenerateContentConfig } from '@google/genai';
import type {
  AnalyzedGameDetail,
  AnalyzedMove,
  ChatMessage,
  CoachingReport,
  CoachingStyle,
  CriticalMomentRef,
  GeminiModelId,
  NotationStyle,
  PuzzleItem,
  SessionStats,
} from '../../shared/types.js';
import { getStoredPreferences } from '../db/database.js';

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

function formatMoveForPrompt(san: string, notationStyle: NotationStyle): string {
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
      ? 'Ton direct et exigeant : va droit au but, nomme les erreurs franchement sans tourner autour du pot, tout en restant très clair et constructif.'
      : style === 'concis'
        ? 'Ton ultra-concis : réponses courtes, listes à puces nettes, zéro bavardage, uniquement des points simples et actionnables.'
        : 'Ton chaleureux et très pédagogue, pensé pour quelqu’un qui veut progresser : explique avec des mots de tous les jours, de façon encourageante et concrète.';

  const notationDesc =
    notationStyle === 'french'
      ? 'Quand tu cites un coup, écris TOUJOURS le nom de la pièce en français à côté de la notation (ex. « ton Cavalier en f3 (Cf3) », « ta Dame en d2 (Dd2) », « le petit roque (O-O) »).'
      : 'Quand tu cites un coup, écris TOUJOURS le nom de la pièce en français à côté de la notation internationale Chess.com (ex. « ton Cavalier en f3 (Nf3) », « ta Dame en d2 (Qd2) », « ton Fou en b5 (Bb5) », « le petit roque (O-O) »).';

  return [
    'Tu es un coach d’échecs francophone bienveillant qui explique à un joueur souhaitant progresser simplement.',
    toneDesc,
    notationDesc,
    describeEloBracket(avgElo),
    'LANGAGE SIMPLE OBLIGATOIRE : n’utilise JAMAIS de jargon technique brut comme « centipions », « Win% », « MultiPV », « ply » ou « prophylaxie ». Parle de pièces non protégées, de menace directe, de double attaque, de roi en danger, de développement ou d’avantage matériel/positionnel en termes humains.',
    'RÈGLE ABSOLUE ANTI-HALLUCINATION : base uniquement ton analyse sur les coups, évaluations Stockfish, variantes PV et statistiques fournis dans le contexte. N’invente jamais de coups, de variantes ni de statistiques absentes des données.',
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

  const compactPayload = {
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
      imprecisionsParPartie: params.stats.avgInaccuraciesPerGame,
      gainsManques: params.stats.totalMissedWins,
    },
    parCouleur: params.stats.colorStats,
    parPhase: params.stats.phaseStats,
    gestionTemps: params.stats.timeStats,
    topOuvertures: params.stats.openings.slice(0, 6),
    momentsCritiques: params.stats.criticalMoments.slice(0, 18).map((m: CriticalMomentRef) => ({
      refKey: `${m.gameId}:${m.ply}`,
      gameId: m.gameId,
      ply: m.ply,
      adversaire: m.opponentUsername,
      date: m.gameDate,
      couleurJoueur: m.playerColor === 'w' ? 'Blancs' : 'Noirs',
      ouverture: m.openingName,
      coup: `${m.moveNumber}${m.playerColor === 'w' ? '.' : '...'} ${formatMoveForPrompt(m.playedSan, cfg.notationStyle)}`,
      meilleurCoup: formatMoveForPrompt(m.bestSan, cfg.notationStyle),
      suiteStockfish: m.pvSan.map((s) => formatMoveForPrompt(s, cfg.notationStyle)).join(' '),
      phase: m.phase,
      type: m.isMissedWin ? 'gain_manque' : m.classification,
      evalAvant: formatEvalText(m.evalBeforeCp, m.mateBefore),
      evalApres: formatEvalText(m.evalAfterCp, m.mateAfter),
      perteWinPct: m.winPctLoss,
      horlogeRestanteSec: m.clockSeconds,
      tempsPasseSec: m.timeSpentSeconds,
      enZeitnot: m.isZeitnot,
      gaffeImpulsive: m.isImpulsiveBlunder,
    })),
  };

  const prompt = `Analyse ces ${params.stats.totalGames} parties Chess.com de ${params.username} (données Stockfish objectives ci-dessous) et produis un bilan de coaching clair et accessible en français au format JSON strict.

Données de la session :
${JSON.stringify(compactPayload, null, 2)}

Réponds UNIQUEMENT avec un objet JSON valide respectant exactement ce schéma :
{
  "summary": "Synthèse chaleureuse et simple de 3 à 4 phrases sur le niveau actuel, ce qui fonctionne et la priorité #1 pour progresser vite",
  "strengths": ["2 à 4 points forts formulés simplement"],
  "recurringWeaknesses": [
    {
      "title": "Nom simple du problème récurrent (ex: Pièces laissées sans défense, Coups joués trop vite)",
      "severity": "high" | "medium" | "low",
      "frequency": "ex: 6 fois sur 10 parties",
      "explanation": "Explication claire sans jargon de pourquoi cette erreur revient dans tes parties",
      "actionableTip": "Réflexe concret et facile à appliquer dès la prochaine partie",
      "exampleRefs": [
        { "gameId": "...", "ply": 24, "label": "vs adversaire — coup 12...Nf6" }
      ]
    }
  ],
  "phaseAnalysis": {
    "opening": "Bilan simple sur le début de partie",
    "middlegame": "Bilan simple sur le milieu de partie",
    "endgame": "Bilan simple sur les fins de partie"
  },
  "timeManagementFeedback": "Analyse simple de la gestion du temps (coups trop rapides / manque de temps en fin de partie)",
  "openingRecommendations": [
    {
      "openingName": "Nom de l'ouverture présente dans topOuvertures",
      "verdict": "Ce qui marche ou ce qui pose problème",
      "suggestion": "Conseil concret d'amélioration"
    }
  ],
  "trainingPlan": [
    {
      "priority": 1,
      "title": "Exercice ou habitude prioritaire",
      "description": "Comment l'appliquer facilement",
      "frequency": "ex: Avant chaque partie"
    }
  ],
  "keyMomentExplanations": {
    "GAME_ID:PLY": "Explication simple de 2-3 phrases pour un débutant : pourquoi le coup joué pose problème, quelle pièce/menace était en jeu, et l'idée du meilleur coup."
  }
}

Important : dans "exampleRefs", utilise uniquement des couples (gameId, ply) présents dans momentsCritiques. Dans "keyMomentExplanations", fournis une explication pour chaque refKey présent dans momentsCritiques.`;

  try {
    const { text, modelUsed } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
      responseMimeType: 'application/json',
    });

    const parsed = JSON.parse(cleanJsonResponse(text)) as Partial<CoachingReport>;

    const report: CoachingReport = {
      summary: parsed.summary ?? 'Bilan généré.',
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
      recurringWeaknesses: Array.isArray(parsed.recurringWeaknesses)
        ? parsed.recurringWeaknesses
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
      trainingPlan: Array.isArray(parsed.trainingPlan) ? parsed.trainingPlan : [],
      keyMomentExplanations:
        parsed.keyMomentExplanations && typeof parsed.keyMomentExplanations === 'object'
          ? parsed.keyMomentExplanations
          : {},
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
  const pv = params.move.pvSan.map((s) => formatMoveForPrompt(s, cfg.notationStyle)).join(' ');

  const prompt = `Explique ce moment d'une partie ${params.game.timeControl} contre ${params.game.opponentUsername} (${params.game.playerElo} vs ${params.game.opponentElo} Elo, ouverture : ${params.game.openingName}).
Position FEN avant le coup : ${params.move.fenBefore}
Camp du joueur : ${params.move.color === 'w' ? 'Blancs' : 'Noirs'}
Coup ${params.move.moveNumber} joué : ${played} (type : ${params.move.classification})
Avantage avant -> après (en valeur de pions pour les Blancs) : ${formatEvalText(params.move.evalBeforeCp, params.move.mateBefore)} -> ${formatEvalText(params.move.evalAfterCp, params.move.mateAfter)}
Meilleur coup conseillé : ${best}
Suite recommandée : ${pv}
${params.move.timeSpentSeconds !== null ? `Temps passé sur ce coup : ${params.move.timeSpentSeconds}s (horloge restante : ${params.move.clockSeconds}s)` : ''}

Rédige une explication claire pour un joueur qui débute ou veut progresser, sans aucun jargon technique (pas de "centipions" ni de "Win%"), en 3 points courts :
1. **Pourquoi ça pose problème :** explique simplement ce que ton coup laisse passer ou met en danger (en nommant la pièce en français).
2. **Quoi jouer à la place :** explique l'idée simple derrière ${best} (suite : ${pv}).
3. **Réflexe à retenir :** une règle simple pour ne plus refaire cette erreur.`;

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
  const pv = puzzle.pvSan.map((s) => formatMoveForPrompt(s, cfg.notationStyle)).join(' ');

  const prompt = `Ce puzzle vient d'une vraie partie du joueur contre ${puzzle.opponentUsername} (${puzzle.openingName}).
FEN : ${puzzle.fen}
Trait aux : ${puzzle.playerColor === 'w' ? 'Blancs' : 'Noirs'}
En partie, le joueur a joué : ${played}.
La meilleure suite conseillée est : ${best} (suite : ${pv}).
Thème : ${puzzle.theme}.

Explique en 3 phrases claires et simples (sans jargon technique) pourquoi ${best} est gagnant ou sauve la position, et pourquoi ${played} échouait.`;

  try {
    const { text } = await generateWithModelFallback(ai, cfg.model, prompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function chatWithCoachGemini(params: {
  scopeType: 'game' | 'session';
  game?: AnalyzedGameDetail;
  ply?: number | null;
  sessionSummaryContext?: string;
  history: ChatMessage[];
  userMessage: string;
}): Promise<string> {
  const cfg = resolveGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error(
      'Aucune clé API Gemini configurée. Renseignez votre clé dans Réglages pour discuter avec le coach.'
    );
  }

  const elo = params.game?.playerElo ?? 1100;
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
  } else if (params.sessionSummaryContext) {
    contextBlock = `CONTEXTE SESSION MULTI-PARTIES :\n${params.sessionSummaryContext}`;
  }

  const historyText = params.history
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'Joueur' : 'Coach'}: ${m.content}`)
    .join('\n');

  const fullPrompt = `${contextBlock}

${historyText ? `HISTORIQUE CONVERSATION :\n${historyText}\n` : ''}QUESTION DU JOUEUR :
${params.userMessage}

Réponds en français de manière claire, simple et directement utile pour progresser (sans jargon technique et sans inventer de coups qui contredisent les données ci-dessus).`;

  try {
    const { text } = await generateWithModelFallback(ai, cfg.model, fullPrompt, {
      systemInstruction,
    });
    return text;
  } catch (err) {
    throw mapGeminiError(err);
  }
}
