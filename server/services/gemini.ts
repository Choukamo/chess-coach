import { GoogleGenAI } from '@google/genai';
import type {
  AnalyzedGameDetail,
  AnalyzedMove,
  ChatMessage,
  CoachingReport,
  CoachingStyle,
  CriticalMomentRef,
  NotationStyle,
  PuzzleItem,
  SessionStats,
} from '../../shared/types.js';
import { getStoredPreferences } from '../db/database.js';

export function resolveGeminiConfig(): {
  apiKey: string | null;
  source: 'settings' | 'env' | 'none';
  model: 'gemini-2.5-flash' | 'gemini-2.5-pro';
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
      ? 'Ton direct et exigeant : va droit au but, nomme les erreurs franchement sans tourner autour du pot, tout en restant constructif.'
      : style === 'concis'
        ? 'Ton ultra-concis : réponses courtes, listes à puces nettes, zéro bavardage, uniquement des points directement actionnables.'
        : 'Ton pédagogue et équilibré : bienveillant mais franc, avec des explications claires, des images simples et des étapes concrètes de progression.';

  const notationDesc =
    notationStyle === 'french'
      ? 'Utilise la notation française des pièces (R=Roi, D=Dame, T=Tour, F=Fou, C=Cavalier, ex: Cf3, Dd2, Fb5).'
      : 'Utilise la notation algébrique internationale Chess.com (K=King, Q=Queen, R=Rook, B=Bishop, N=Knight, ex: Nf3, Qd2, Bb5).';

  return [
    'Tu es un coach d’échecs francophone expérimenté.',
    toneDesc,
    notationDesc,
    describeEloBracket(avgElo),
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
      'Quota de l’API Gemini atteint temporairement (429). Patientez une minute ou passez sur Gemini 2.5 Flash.'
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
    momentsCritiques: params.stats.criticalMoments.slice(0, 14).map((m: CriticalMomentRef) => ({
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

  const prompt = `Analyse ces ${params.stats.totalGames} parties Chess.com de ${params.username} (données Stockfish objectives ci-dessous) et produis un bilan de coaching complet en français au format JSON strict.

Données de la session :
${JSON.stringify(compactPayload, null, 2)}

Réponds UNIQUEMENT avec un objet JSON valide respectant exactement ce schéma :
{
  "summary": "Synthèse globale de 3 à 5 phrases sur le niveau actuel, le bilan et le levier principal de progression",
  "strengths": ["2 à 4 points forts appuyés sur les chiffres"],
  "recurringWeaknesses": [
    {
      "title": "Nom concret du schéma d'erreur récurrent",
      "severity": "high" | "medium" | "low",
      "frequency": "ex: 6 occurrences sur 10 parties",
      "explanation": "Explication claire de pourquoi cette erreur revient dans sa façon de jouer",
      "actionableTip": "Réflexe concret à appliquer dès la prochaine partie",
      "exampleRefs": [
        { "gameId": "...", "ply": 24, "label": "vs adversaire — coup 12...Cf6" }
      ]
    }
  ],
  "phaseAnalysis": {
    "opening": "Bilan précis sur les ouvertures jouées",
    "middlegame": "Bilan précis sur le milieu de jeu",
    "endgame": "Bilan précis sur les finales"
  },
  "timeManagementFeedback": "Analyse de la gestion du temps (coups trop rapides / impulsifs, zeitnot, cadences 5/10 min)",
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
      "description": "Comment s'entraîner concrètement",
      "frequency": "ex: 10 min avant chaque session"
    }
  ],
  "keyMomentExplanations": {
    "GAME_ID:PLY": "Explication pédagogique de 2-3 phrases pour ce moment critique précis (en citant le coup joué et la suite Stockfish)."
  }
}

Important : dans "exampleRefs", utilise uniquement des couples (gameId, ply) présents dans momentsCritiques. Dans "keyMomentExplanations", fournis une explication pour chaque refKey présent dans momentsCritiques.`;

  try {
    const response = await ai.models.generateContent({
      model: cfg.model,
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        temperature: 0.35,
      },
    });

    const rawText = response.text ?? '';
    const parsed = JSON.parse(cleanJsonResponse(rawText)) as Partial<CoachingReport>;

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
      modelUsed: cfg.model,
      coachingStyle: cfg.coachingStyle,
    };

    return { report, modelUsed: cfg.model };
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
Coup ${params.move.moveNumber} joué : ${played} (classification : ${params.move.classification}, perte : -${params.move.winPctLoss}% chances de gain)
Évaluation avant : ${formatEvalText(params.move.evalBeforeCp, params.move.mateBefore)} -> Évaluation après : ${formatEvalText(params.move.evalAfterCp, params.move.mateAfter)}
Meilleur coup Stockfish : ${best}
Variante principale Stockfish : ${pv}
${params.move.timeSpentSeconds !== null ? `Temps passé sur ce coup : ${params.move.timeSpentSeconds}s (horloge restante : ${params.move.clockSeconds}s)` : ''}

En 3 à 4 phrases maximum en français :
1. Explique pourquoi ${played} pose problème (menace ignorée, faiblesse créée ou perte matérielle/tactique).
2. Explique l'idée derrière ${best} et la suite ${pv}.
3. Donne un réflexe simple à retenir en partie.`;

  try {
    const response = await ai.models.generateContent({
      model: cfg.model,
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.35,
      },
    });
    return (response.text ?? '').trim();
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
En partie, le joueur a joué : ${played} (perte ${puzzle.winPctLoss}%).
La solution Stockfish est : ${best} (suite : ${pv}).
Thème : ${puzzle.theme}.

Explique en 3 phrases claires pourquoi ${best} est gagnant ou sauve la position, et pourquoi ${played} échouait.`;

  try {
    const response = await ai.models.generateContent({
      model: cfg.model,
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.35,
      },
    });
    return (response.text ?? '').trim();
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
    ? `- POSITION ACTUELLEMENT AFFICHÉE (après coup ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'} ${formatMoveForPrompt(currentMove.san, cfg.notationStyle)}, ply ${currentMove.ply}) :
  * FEN avant le coup : ${currentMove.fenBefore}
  * FEN après le coup : ${currentMove.fenAfter}
  * Eval avant -> après : ${formatEvalText(currentMove.evalBeforeCp, currentMove.mateBefore)} -> ${formatEvalText(currentMove.evalAfterCp, currentMove.mateAfter)}
  * Meilleur coup Stockfish sur cette position : ${formatMoveForPrompt(currentMove.bestMoveSan, cfg.notationStyle)} (variante : ${currentMove.pvSan.map((s) => formatMoveForPrompt(s, cfg.notationStyle)).join(' ')})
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

Réponds en français de manière claire, structurée et directement utile pour progresser (sans jamais inventer de coups qui contredisent les données Stockfish ci-dessus).`;

  try {
    const response = await ai.models.generateContent({
      model: cfg.model,
      contents: fullPrompt,
      config: {
        systemInstruction,
        temperature: 0.4,
      },
    });
    return (response.text ?? '').trim();
  } catch (err) {
    throw mapGeminiError(err);
  }
}
