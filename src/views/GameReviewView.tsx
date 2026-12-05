import { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronUp,
  Eye,
  FlipVertical2,
  MessageSquare,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { Arrow } from 'react-chessboard';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AnalyzedGameDetail,
  AnalyzedMove,
  AppSettings,
  NotationStyle,
  SessionDetail,
} from '../../shared/types';
import { ChessboardPanel } from '../components/ChessboardPanel';
import { CoachAvatar } from '../components/CoachAvatar';
import { CoachChat } from '../components/CoachChat';
import { EvalBar } from '../components/EvalBar';
import { api } from '../utils/api';
import {
  classificationBadgeClass,
  formatClassificationLabel,
  formatClock,
  formatOutcomeLabel,
  formatPhaseLabel,
  formatSan,
} from '../utils/chessFormat';

interface GameReviewViewProps {
  activeSession: SessionDetail | null;
  selectedGameId: string | null;
  selectedPly: number;
  settings: AppSettings | null;
  onSelectGame: (gameId: string, ply?: number) => void;
  onOpenSettings: () => void;
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function buildFallbackCoachText(
  move: AnalyzedMove | null,
  notationStyle: NotationStyle
): string {
  if (!move) {
    return 'Utilise « Erreur suivante → » pour voir tes moments clés (0 requête IA).';
  }
  const played = formatSan(move.san, notationStyle);
  const best = formatSan(move.bestMoveSan, notationStyle);
  const isErr =
    move.classification === 'blunder' ||
    move.classification === 'mistake' ||
    move.classification === 'inaccuracy' ||
    move.isMissedWin;

  if (!isErr || !best || move.uci === move.bestMoveUci) {
    if (move.classification === 'book') {
      return `Coup d’ouverture classique : ${played}.`;
    }
    return `Bon coup (${played}).`;
  }

  const speedHint = move.isImpulsiveBlunder
    ? ` (joué en ${move.timeSpentSeconds}s, trop vite)`
    : '';

  if (move.isMissedWin) {
    return `Gain manqué${speedHint} : tu as joué ${played}, mais ${best} prenait un gros avantage.`;
  }
  return `Non, là ce n’est pas bon${speedHint} : ${played} affaiblit ta position, joue plutôt ${best}.`;
}

export function GameReviewView({
  activeSession,
  selectedGameId,
  selectedPly,
  settings,
  onSelectGame,
  onOpenSettings,
}: GameReviewViewProps) {
  const [game, setGame] = useState<AnalyzedGameDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [ply, setPly] = useState(selectedPly);
  const [flipped, setFlipped] = useState(false);
  const [previewBestMove, setPreviewBestMove] = useState(false);
  const [panelView, setPanelView] = useState<'coach' | 'moves'>('coach');
  const [explainingPly, setExplainingPly] = useState<number | null>(null);
  const [explainError, setExplainError] = useState<string | null>(null);
  const [showChat, setShowChat] = useState(false);

  const notationStyle = settings?.notationStyle ?? 'plain_french';
  const targetGameId = selectedGameId ?? activeSession?.games[0]?.id ?? null;

  useEffect(() => {
    setPly(selectedPly);
    setPreviewBestMove(false);
  }, [selectedPly, targetGameId]);

  useEffect(() => {
    if (!targetGameId) {
      setGame(null);
      setLoadError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    setExplainError(null);
    api
      .getGame(targetGameId)
      .then((g) => {
        if (!active) return;
        setGame(g);
        setFlipped(false);
        setPreviewBestMove(false);
        // Auto-jump to first real mistake if arriving at ply 0
        if (selectedPly === 0) {
          const firstErr = g.moves.find(
            (m) =>
              m.isPlayerMove &&
              (m.classification === 'blunder' ||
                m.classification === 'mistake' ||
                m.isMissedWin)
          );
          if (firstErr) {
            setPly(firstErr.ply);
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setGame(null);
        setLoadError(err instanceof Error ? err.message : 'Erreur lors du chargement de la partie.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [targetGameId, reloadNonce]);

  const currentMove: AnalyzedMove | null = useMemo(() => {
    if (!game || ply <= 0) return null;
    return game.moves[ply - 1] ?? null;
  }, [game, ply]);

  // Explicit on-demand explanation (0 automatic Gemini request while browsing moves)
  const handleAskAiExplanation = async () => {
    if (!game || !currentMove) return;
    if (game.explanations[currentMove.ply]) return;

    setExplainingPly(currentMove.ply);
    setExplainError(null);
    try {
      const res = await api.explainMove(game.id, currentMove.ply);
      setGame((prev) =>
        prev
          ? {
              ...prev,
              explanations: {
                ...prev.explanations,
                [currentMove.ply]: res.explanation,
              },
            }
          : prev
      );
    } catch (err) {
      setExplainError(err instanceof Error ? err.message : 'Erreur Gemini.');
    } finally {
      setExplainingPly(null);
    }
  };

  // Keyboard navigation
  useEffect(() => {
    if (!game) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPreviewBestMove(false);
        setPly((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPreviewBestMove(false);
        setPly((p) => Math.min(game.moves.length, p + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setPreviewBestMove(false);
        setPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setPreviewBestMove(false);
        setPly(game.moves.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [game]);

  const bestMoveFen = useMemo(() => {
    if (!previewBestMove || !currentMove || currentMove.bestMoveUci.length < 4) return null;
    try {
      const c = new Chess(currentMove.fenBefore);
      const m = c.move({
        from: currentMove.bestMoveUci.slice(0, 2),
        to: currentMove.bestMoveUci.slice(2, 4),
        promotion: currentMove.bestMoveUci.length > 4 ? currentMove.bestMoveUci[4] : undefined,
      });
      return m ? c.fen() : null;
    } catch {
      return null;
    }
  }, [previewBestMove, currentMove]);

  const currentFen = bestMoveFen ?? (currentMove ? currentMove.fenAfter : START_FEN);
  const currentEvalCp = previewBestMove
    ? currentMove?.evalBeforeCp ?? 20
    : currentMove
      ? currentMove.evalAfterCp
      : 20;
  const currentMate = previewBestMove
    ? currentMove?.mateBefore ?? null
    : currentMove
      ? currentMove.mateAfter
      : null;

  const baseOrientation: 'white' | 'black' =
    game?.playerColor === 'b' ? 'black' : 'white';
  const orientation: 'white' | 'black' = flipped
    ? baseOrientation === 'white'
      ? 'black'
      : 'white'
    : baseOrientation;

  const isErrorMove = Boolean(
    currentMove &&
      (currentMove.classification === 'blunder' ||
        currentMove.classification === 'mistake' ||
        currentMove.classification === 'inaccuracy' ||
        currentMove.isMissedWin)
  );

  const arrows: Arrow[] = useMemo(() => {
    if (!currentMove) return [];
    const list: Arrow[] = [];
    if (previewBestMove && currentMove.bestMoveUci.length >= 4) {
      list.push({
        startSquare: currentMove.bestMoveUci.slice(0, 2),
        endSquare: currentMove.bestMoveUci.slice(2, 4),
        color: 'rgba(129, 182, 76, 0.92)',
      });
      return list;
    }
    if (isErrorMove && currentMove.bestMoveUci.length >= 4 && currentMove.uci !== currentMove.bestMoveUci) {
      list.push({
        startSquare: currentMove.bestMoveUci.slice(0, 2),
        endSquare: currentMove.bestMoveUci.slice(2, 4),
        color: 'rgba(129, 182, 76, 0.9)',
      });
      list.push({
        startSquare: currentMove.from,
        endSquare: currentMove.to,
        color: 'rgba(250, 65, 45, 0.78)',
      });
    }
    return list;
  }, [currentMove, previewBestMove, isErrorMove]);

  const highlightSquares = useMemo(() => {
    if (!currentMove) return {};
    if (previewBestMove && currentMove.bestMoveUci.length >= 4) {
      return {
        [currentMove.bestMoveUci.slice(0, 2)]: { backgroundColor: 'rgba(129, 182, 76, 0.35)' },
        [currentMove.bestMoveUci.slice(2, 4)]: { backgroundColor: 'rgba(129, 182, 76, 0.5)' },
      };
    }
    return {
      [currentMove.from]: { backgroundColor: 'rgba(245, 246, 130, 0.42)' },
      [currentMove.to]: { backgroundColor: 'rgba(245, 246, 130, 0.56)' },
    };
  }, [currentMove, previewBestMove]);

  const evalChartData = useMemo(() => {
    if (!game) return [];
    return game.moves.map((m) => {
      const capped =
        m.mateAfter !== null
          ? m.mateAfter > 0
            ? 8
            : -8
          : Math.max(-8, Math.min(8, Math.round((m.evalAfterCp / 100) * 10) / 10));
      return { ply: m.ply, eval: capped };
    });
  }, [game]);

  const movePairs = useMemo(() => {
    if (!game) return [];
    const pairs: Array<{ moveNumber: number; white?: AnalyzedMove; black?: AnalyzedMove }> = [];
    for (let i = 0; i < game.moves.length; i += 2) {
      pairs.push({
        moveNumber: Math.floor(i / 2) + 1,
        white: game.moves[i],
        black: game.moves[i + 1],
      });
    }
    return pairs;
  }, [game]);

  const keyMoments = useMemo(() => {
    if (!game) return [];
    return game.moves.filter(
      (m) =>
        m.isPlayerMove &&
        (m.classification === 'blunder' || m.classification === 'mistake' || m.isMissedWin)
    );
  }, [game]);

  if (!activeSession || activeSession.games.length === 0) {
    return (
      <div className="chess-card empty-state">
        <h2>Aucune partie chargée</h2>
        <p>
          Lance d’abord une analyse dans « Mon Coach » pour revoir tes vraies erreurs sur l’échiquier.
        </p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="banner error">
        <span>{loadError}</span>
        <button type="button" className="btn btn-sm" onClick={() => setReloadNonce((n) => n + 1)}>
          Réessayer
        </button>
      </div>
    );
  }

  if ((loading || targetGameId) && !game) {
    return (
      <div className="chess-card empty-state">
        <p>Chargement de la partie…</p>
      </div>
    );
  }

  if (!game) return null;

  // Compute clocks at current ply
  let whiteClock: number | null = game.baseSeconds || null;
  let blackClock: number | null = game.baseSeconds || null;
  for (let i = 0; i < ply; i++) {
    const m = game.moves[i];
    if (!m) break;
    if (m.color === 'w' && m.clockSeconds !== null) whiteClock = m.clockSeconds;
    if (m.color === 'b' && m.clockSeconds !== null) blackClock = m.clockSeconds;
  }

  const topIsBlack = orientation === 'white';
  const topPlayer = topIsBlack
    ? { name: game.blackUsername, elo: game.blackElo, color: 'b' as const, clock: blackClock }
    : { name: game.whiteUsername, elo: game.whiteElo, color: 'w' as const, clock: whiteClock };
  const bottomPlayer = topIsBlack
    ? { name: game.whiteUsername, elo: game.whiteElo, color: 'w' as const, clock: whiteClock }
    : { name: game.blackUsername, elo: game.blackElo, color: 'b' as const, clock: blackClock };

  const currentErrIdx = currentMove
    ? keyMoments.findIndex((km) => km.ply === currentMove.ply)
    : -1;
  const prevErr =
    [...keyMoments].reverse().find((km) => km.ply < ply) ?? null;
  const nextErr =
    keyMoments.find((km) => km.ply > ply) ?? null;

  const gameIdxInSession = activeSession.games.findIndex((g) => g.id === game.id);
  const nextGame =
    gameIdxInSession >= 0 && gameIdxInSession < activeSession.games.length - 1
      ? activeSession.games[gameIdxInSession + 1]
      : null;

  const aiExplanation = currentMove ? game.explanations[currentMove.ply] : undefined;
  const isExplainingNow = Boolean(currentMove && explainingPly === currentMove.ply);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>
            {game.whiteUsername} vs {game.blackUsername}
          </h1>
          <p className="page-subtitle">
            {game.openingName} · <strong>{formatOutcomeLabel(game.playerOutcome)}</strong> ·{' '}
            {game.playerAccuracy}% de précision
          </p>
        </div>

        <select
          className="select"
          style={{ width: 'auto', minWidth: 250 }}
          value={game.id}
          onChange={(e) => onSelectGame(e.target.value, 0)}
          aria-label="Sélectionner une partie"
        >
          {!activeSession.games.some((g) => g.id === game.id) && (
            <option value={game.id}>
              {formatOutcomeLabel(game.playerOutcome)} vs {game.opponentUsername} ({game.playerAccuracy}%)
            </option>
          )}
          {activeSession.games.map((g, idx) => (
            <option key={g.id} value={g.id}>
              Partie #{idx + 1} · {formatOutcomeLabel(g.playerOutcome)} vs {g.opponentUsername} ({g.blunders} gaffe{g.blunders > 1 ? 's' : ''})
            </option>
          ))}
        </select>
      </header>

      <div className="review-layout">
        {/* Left: Chess.com Green Board + EvalBar + Controls + Eval Curve */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <div className="player-strip">
            <span className="player-strip-name">
              <span className={`color-square ${topPlayer.color}`} />
              <span>{topPlayer.name}</span>
              <span className="mono" style={{ color: 'var(--ink-muted)', fontWeight: 500 }}>
                ({topPlayer.elo})
              </span>
            </span>
            <span className={`clock-pill ${topPlayer.clock !== null && topPlayer.clock < 30 ? 'low' : ''}`}>
              {formatClock(topPlayer.clock)}
            </span>
          </div>

          <div className="board-stage">
            <EvalBar evalCp={currentEvalCp} mate={currentMate} orientation={orientation} />
            <div className="board-container">
              <ChessboardPanel
                boardId={`review-board-${game.id}`}
                fen={currentFen}
                orientation={orientation}
                arrows={arrows}
                highlightSquares={highlightSquares}
                interactive={false}
              />
            </div>
          </div>

          <div className="player-strip">
            <span className="player-strip-name">
              <span className={`color-square ${bottomPlayer.color}`} />
              <span>{bottomPlayer.name}</span>
              <span className="mono" style={{ color: 'var(--ink-muted)', fontWeight: 500 }}>
                ({bottomPlayer.elo})
              </span>
            </span>
            <span className={`clock-pill ${bottomPlayer.clock !== null && bottomPlayer.clock < 30 ? 'low' : ''}`}>
              {formatClock(bottomPlayer.clock)}
            </span>
          </div>

          <div className="board-controls">
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPreviewBestMove(false);
                  setPly(0);
                }}
                disabled={ply === 0}
                title="Début"
              >
                <ChevronsLeft size={16} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPreviewBestMove(false);
                  setPly((p) => Math.max(0, p - 1));
                }}
                disabled={ply === 0}
                title="Coup précédent"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPreviewBestMove(false);
                  setPly((p) => Math.min(game.moves.length, p + 1));
                }}
                disabled={ply >= game.moves.length}
                title="Coup suivant"
              >
                <ChevronRight size={16} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPreviewBestMove(false);
                  setPly(game.moves.length);
                }}
                disabled={ply >= game.moves.length}
                title="Fin"
              >
                <ChevronsRight size={16} />
              </button>
            </div>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setFlipped((f) => !f)}
            >
              <FlipVertical2 size={14} />
              <span>Retourner</span>
            </button>
          </div>

          <div className="chess-card compact">
            <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)', marginBottom: 4 }}>
              Évolution de la partie (clique sur la courbe pour te déplacer)
            </div>
            <div style={{ width: '100%', height: 92 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={evalChartData}
                  onClick={(e) => {
                    const idx = Number(e?.activeTooltipIndex);
                    if (Number.isFinite(idx) && evalChartData[idx]) {
                      setPreviewBestMove(false);
                      setPly(evalChartData[idx].ply);
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="ply" hide />
                  <YAxis domain={[-8, 8]} hide />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.22)" />
                  <Tooltip
                    contentStyle={{
                      background: '#262421',
                      border: 'none',
                      borderRadius: 8,
                      color: '#F4F3F1',
                    }}
                    formatter={(v: unknown) => [`${String(v ?? '')}`, 'Avantage']}
                    labelFormatter={(l) => `Coup ${Math.ceil(Number(l) / 2)}`}
                  />
                  <Area
                    type="monotone"
                    dataKey="eval"
                    stroke="#81B64C"
                    fill="rgba(129, 182, 76, 0.22)"
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Right: Proactive Guided Coach Panel */}
        <div className="chess-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div className="segmented-bar">
              <button
                type="button"
                className={`segmented-btn ${panelView === 'coach' ? 'active' : ''}`}
                onClick={() => setPanelView('coach')}
              >
                Coach guidé
              </button>
              <button
                type="button"
                className={`segmented-btn ${panelView === 'moves' ? 'active' : ''}`}
                onClick={() => setPanelView('moves')}
              >
                Tous les coups ({game.moves.length})
              </button>
            </div>

            {keyMoments.length > 0 && (
              <span className="mono" style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>
                {currentErrIdx >= 0
                  ? `Erreur ${currentErrIdx + 1} / ${keyMoments.length}`
                  : `${keyMoments.length} erreur${keyMoments.length > 1 ? 's' : ''} dans cette partie`}
              </span>
            )}
          </div>

          {panelView === 'coach' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Moment Header */}
              {currentMove ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={classificationBadgeClass(currentMove.classification)}>
                      {formatClassificationLabel(
                        currentMove.classification,
                        currentMove.isMissedWin
                      )}
                    </span>
                    <strong style={{ fontSize: '1.05rem' }}>
                      Coup {currentMove.moveNumber} ·{' '}
                      <span className="mono">
                        {previewBestMove
                          ? `${formatSan(currentMove.bestMoveSan, notationStyle)} (conseillé)`
                          : formatSan(currentMove.san, notationStyle)}
                      </span>
                    </strong>
                  </div>
                  <span className="badge badge-neutral">
                    {formatPhaseLabel(currentMove.phase)}
                  </span>
                </div>
              ) : (
                <div style={{ fontWeight: 700, fontSize: '1rem' }}>
                  Début de la partie
                </div>
              )}

              {/* Bulle du Coach (sans requête auto) */}
              <div className="coach-bubble-wrap">
                <CoachAvatar size="md" />
                <div className="coach-bubble">
                  {isExplainingNow ? (
                    <p style={{ color: '#5C564E' }}>
                      Je regarde cette position pour te l’expliquer simplement…
                    </p>
                  ) : aiExplanation ? (
                    <div style={{ whiteSpace: 'pre-wrap' }}>{aiExplanation}</div>
                  ) : (
                    <p>{buildFallbackCoachText(currentMove, notationStyle)}</p>
                  )}

                  {explainError && (
                    <p style={{ color: '#C53B2B', fontSize: '0.84rem', marginTop: 8 }}>
                      {explainError}
                    </p>
                  )}

                  {currentMove && isErrorMove && (
                    <div className="coach-bubble-actions">
                      {currentMove.bestMoveSan && currentMove.uci !== currentMove.bestMoveUci && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{
                            background: previewBestMove ? '#302E2B' : '#81B64C',
                            color: '#FFFFFF',
                          }}
                          onClick={() => setPreviewBestMove((v) => !v)}
                        >
                          {previewBestMove ? <RotateCcw size={14} /> : <Eye size={14} />}
                          <span>
                            {previewBestMove
                              ? `Revenir à mon coup (${formatSan(currentMove.san, notationStyle)})`
                              : `Voir le meilleur coup (${formatSan(currentMove.bestMoveSan, notationStyle)})`}
                          </span>
                        </button>
                      )}

                      {settings?.hasGeminiKey && !aiExplanation && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ background: '#EFECE7', color: '#302E2B' }}
                          onClick={() => void handleAskAiExplanation()}
                          disabled={isExplainingNow}
                        >
                          <Sparkles size={14} />
                          <span>
                            {isExplainingNow
                              ? 'Explication en cours…'
                              : 'Demander pourquoi au Coach IA (1 requête)'}
                          </span>
                        </button>
                      )}

                      {!settings?.hasGeminiKey && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ background: '#EFECE7', color: '#302E2B' }}
                          onClick={onOpenSettings}
                        >
                          Activer l’explication IA
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Guided Error Navigation */}
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  disabled={!prevErr}
                  onClick={() => {
                    if (prevErr) {
                      setPreviewBestMove(false);
                      setPly(prevErr.ply);
                    }
                  }}
                >
                  ← Erreur précédente
                </button>

                {nextErr ? (
                  <button
                    type="button"
                    className="btn btn-chess"
                    style={{ flex: 1.4 }}
                    onClick={() => {
                      setPreviewBestMove(false);
                      setPly(nextErr.ply);
                    }}
                  >
                    Erreur suivante →
                  </button>
                ) : nextGame ? (
                  <button
                    type="button"
                    className="btn btn-chess"
                    style={{ flex: 1.4 }}
                    onClick={() => onSelectGame(nextGame.id, 0)}
                  >
                    Partie suivante →
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-chess"
                    style={{ flex: 1.4 }}
                    disabled
                  >
                    Dernière erreur vue
                  </button>
                )}
              </div>

              {/* Chat IA replié par défaut pour éviter l'encombrement et les requêtes involontaires */}
              <div>
                <button
                  type="button"
                  className="collapse-toggle"
                  onClick={() => setShowChat((v) => !v)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <MessageSquare size={15} />
                    <span>Poser une question au Coach (IA)</span>
                  </span>
                  {showChat ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>

                {showChat && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: 14,
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--bg-canvas)',
                    }}
                  >
                    <CoachChat
                      scopeType="game"
                      scopeId={game.id}
                      ply={ply}
                      contextLabel={
                        currentMove
                          ? `coup ${currentMove.moveNumber} (${formatSan(currentMove.san, notationStyle)})`
                          : `cette partie`
                      }
                      suggestions={[
                        'Explique-moi ça encore plus simplement',
                        'Quelle était la menace adverse ici ?',
                        'Pourquoi le coup conseillé est-il meilleur ?',
                        'Comment éviter cette erreur la prochaine fois ?',
                      ]}
                      hasGeminiKey={Boolean(settings?.hasGeminiKey)}
                      onOpenSettings={onOpenSettings}
                    />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="moves-scroll">
              {movePairs.map((pair) => (
                <div key={pair.moveNumber} className="move-row">
                  <div className="move-num">{pair.moveNumber}.</div>
                  {[pair.white, pair.black].map((m, idx) =>
                    m ? (
                      <button
                        key={m.ply}
                        type="button"
                        className={`move-cell ${ply === m.ply ? 'active' : ''}`}
                        onClick={() => {
                          setPreviewBestMove(false);
                          setPly(m.ply);
                          setPanelView('coach');
                        }}
                      >
                        <span className="mono">{formatSan(m.san, notationStyle, true)}</span>
                        {(m.classification === 'blunder' ||
                          m.classification === 'mistake' ||
                          m.classification === 'inaccuracy' ||
                          m.isMissedWin) && (
                          <span
                            className={classificationBadgeClass(m.classification)}
                            style={{ fontSize: '0.67rem', padding: '1px 6px' }}
                          >
                            {m.isMissedWin
                              ? '??!'
                              : m.classification === 'blunder'
                                ? '??'
                                : m.classification === 'mistake'
                                  ? '?'
                                  : '?!'}
                          </span>
                        )}
                      </button>
                    ) : (
                      <div key={`empty-${idx}`} />
                    )
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
