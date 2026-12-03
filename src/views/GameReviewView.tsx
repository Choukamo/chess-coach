import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FlipVertical2,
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
  SessionDetail,
} from '../../shared/types';
import { ChessboardPanel } from '../components/ChessboardPanel';
import { CoachChat } from '../components/CoachChat';
import { EvalBar } from '../components/EvalBar';
import { api } from '../utils/api';
import {
  classificationBadgeClass,
  formatClassificationLabel,
  formatClock,
  formatEval,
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
  const [rightTab, setRightTab] = useState<'moves' | 'chat' | 'stats'>('moves');
  const [explainingPly, setExplainingPly] = useState<number | null>(null);
  const [explainError, setExplainError] = useState<string | null>(null);

  const notationStyle = settings?.notationStyle ?? 'international';

  const targetGameId =
    selectedGameId ?? activeSession?.games[0]?.id ?? null;

  useEffect(() => {
    setPly(selectedPly);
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

  // Keyboard navigation
  useEffect(() => {
    if (!game) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPly((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPly((p) => Math.min(game.moves.length, p + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setPly(game.moves.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [game]);

  const currentMove: AnalyzedMove | null = useMemo(() => {
    if (!game || ply <= 0) return null;
    return game.moves[ply - 1] ?? null;
  }, [game, ply]);

  const currentFen = currentMove ? currentMove.fenAfter : START_FEN;
  const currentEvalCp = currentMove ? currentMove.evalAfterCp : 20;
  const currentMate = currentMove ? currentMove.mateAfter : null;

  const baseOrientation: 'white' | 'black' =
    game?.playerColor === 'b' ? 'black' : 'white';
  const orientation: 'white' | 'black' = flipped
    ? baseOrientation === 'white'
      ? 'black'
      : 'white'
    : baseOrientation;

  const arrows: Arrow[] = useMemo(() => {
    if (!currentMove) return [];
    const list: Arrow[] = [];
    const isErrorMove =
      currentMove.classification === 'blunder' ||
      currentMove.classification === 'mistake' ||
      currentMove.classification === 'inaccuracy';

    if (isErrorMove && currentMove.bestMoveUci.length >= 4) {
      list.push({
        startSquare: currentMove.bestMoveUci.slice(0, 2),
        endSquare: currentMove.bestMoveUci.slice(2, 4),
        color: 'rgba(37, 95, 62, 0.88)',
      });
      list.push({
        startSquare: currentMove.from,
        endSquare: currentMove.to,
        color: 'rgba(197, 59, 43, 0.72)',
      });
    }
    return list;
  }, [currentMove]);

  const highlightSquares = useMemo(() => {
    if (!currentMove) return {};
    return {
      [currentMove.from]: { backgroundColor: 'rgba(218, 179, 75, 0.32)' },
      [currentMove.to]: { backgroundColor: 'rgba(218, 179, 75, 0.45)' },
    };
  }, [currentMove]);

  const evalChartData = useMemo(() => {
    if (!game) return [];
    return game.moves.map((m) => {
      const capped = m.mateAfter !== null
        ? m.mateAfter > 0
          ? 8
          : -8
        : Math.max(-8, Math.min(8, Math.round((m.evalAfterCp / 100) * 10) / 10));
      return {
        ply: m.ply,
        label: `${m.moveNumber}${m.color === 'w' ? '.' : '...'}${formatSan(m.san, notationStyle)}`,
        eval: capped,
      };
    });
  }, [game, notationStyle]);

  const movePairs = useMemo(() => {
    if (!game) return [];
    const pairs: Array<{
      moveNumber: number;
      white?: AnalyzedMove;
      black?: AnalyzedMove;
    }> = [];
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
        (m.classification === 'blunder' ||
          m.classification === 'mistake' ||
          m.isMissedWin)
    );
  }, [game]);

  const handleExplainMove = async (targetPly: number) => {
    if (!game) return;
    setExplainingPly(targetPly);
    setExplainError(null);
    try {
      const res = await api.explainMove(game.id, targetPly);
      setGame((prev) =>
        prev
          ? {
              ...prev,
              explanations: {
                ...prev.explanations,
                [targetPly]: res.explanation,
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

  if (!activeSession || activeSession.games.length === 0) {
    return (
      <div className="paper-card empty-state">
        <h2>Aucune partie chargée</h2>
        <p>
          Analyse d’abord tes parties dans l’onglet « Analyser » pour ouvrir l’échiquier interactif.
        </p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="banner error">
        <span>{loadError}</span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setReloadNonce((n) => n + 1)}
        >
          Réessayer
        </button>
      </div>
    );
  }

  if ((loading || targetGameId) && !game) {
    return (
      <div className="paper-card empty-state">
        <p>Chargement de la partie et des évaluations Stockfish…</p>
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

  const activeExplanation = currentMove ? game.explanations[currentMove.ply] : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>
            {game.whiteUsername} vs {game.blackUsername}
          </h1>
          <p className="page-subtitle">
            {game.openingName} · {game.timeControl} ·{' '}
            <strong>{formatOutcomeLabel(game.playerOutcome)}</strong> ({game.playerAccuracy}% précision,{' '}
            {game.blunders} gaffe{game.blunders > 1 ? 's' : ''})
          </p>
        </div>

        <select
          className="select"
          style={{ width: 'auto', minWidth: 270 }}
          value={game.id}
          onChange={(e) => onSelectGame(e.target.value, 0)}
          aria-label="Sélectionner une partie"
        >
          {!activeSession.games.some((g) => g.id === game.id) && (
            <option value={game.id}>
              Puzzle · {formatOutcomeLabel(game.playerOutcome)} vs {game.opponentUsername} ({game.playerAccuracy}%)
            </option>
          )}
          {activeSession.games.map((g, idx) => (
            <option key={g.id} value={g.id}>
              #{idx + 1} · {formatOutcomeLabel(g.playerOutcome)} vs {g.opponentUsername} ({g.playerAccuracy}%)
            </option>
          ))}
        </select>
      </header>

      <div className="review-layout">
        {/* Left: Board + EvalBar + Clocks + Eval Curve */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="player-strip">
            <span className="player-strip-name">
              <span className={`color-square ${topPlayer.color}`} />
              <span>{topPlayer.name}</span>
              <span className="mono" style={{ color: 'var(--ink-muted)', fontWeight: 400 }}>
                ({topPlayer.elo})
              </span>
            </span>
            <span
              className={`clock-pill ${
                topPlayer.clock !== null && topPlayer.clock < 30 ? 'low' : ''
              }`}
            >
              {formatClock(topPlayer.clock)}
            </span>
          </div>

          <div className="board-stage">
            <EvalBar
              evalCp={currentEvalCp}
              mate={currentMate}
              orientation={orientation}
            />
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
              <span className="mono" style={{ color: 'var(--ink-muted)', fontWeight: 400 }}>
                ({bottomPlayer.elo})
              </span>
            </span>
            <span
              className={`clock-pill ${
                bottomPlayer.clock !== null && bottomPlayer.clock < 30 ? 'low' : ''
              }`}
            >
              {formatClock(bottomPlayer.clock)}
            </span>
          </div>

          <div className="board-controls">
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPly(0)}
                disabled={ply === 0}
                title="Début (Home)"
              >
                <ChevronsLeft size={16} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPly((p) => Math.max(0, p - 1))}
                disabled={ply === 0}
                title="Coup précédent (←)"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPly((p) => Math.min(game.moves.length, p + 1))}
                disabled={ply >= game.moves.length}
                title="Coup suivant (→)"
              >
                <ChevronRight size={16} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPly(game.moves.length)}
                disabled={ply >= game.moves.length}
                title="Fin (End)"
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

          {/* Eval Chart */}
          <div className="paper-card compact">
            <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', marginBottom: 6 }}>
              Courbe d’évaluation (clique un point pour sauter au coup)
            </div>
            <div style={{ width: '100%', height: 110 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={evalChartData}
                  onClick={(e) => {
                    const idx = Number(e?.activeTooltipIndex);
                    if (Number.isFinite(idx) && evalChartData[idx]) {
                      setPly(evalChartData[idx].ply);
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4DDD0" />
                  <XAxis dataKey="ply" hide />
                  <YAxis domain={[-8, 8]} hide />
                  <ReferenceLine y={0} stroke="#847C71" />
                  <Tooltip
                    formatter={(v: unknown) => [`${v}`, 'Eval (pions)']}
                    labelFormatter={(l) => `Demi-coup ${l}`}
                  />
                  <Area
                    type="monotone"
                    dataKey="eval"
                    stroke="#255F3E"
                    fill="rgba(37, 95, 62, 0.16)"
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Right: Tabs */}
        <div className="paper-card">
          <div className="tabs-bar">
            <button
              type="button"
              className={`tab-btn ${rightTab === 'moves' ? 'active' : ''}`}
              onClick={() => setRightTab('moves')}
            >
              Coups &amp; Moments clés
            </button>
            <button
              type="button"
              className={`tab-btn ${rightTab === 'chat' ? 'active' : ''}`}
              onClick={() => setRightTab('chat')}
            >
              Chat Coach IA
            </button>
            <button
              type="button"
              className={`tab-btn ${rightTab === 'stats' ? 'active' : ''}`}
              onClick={() => setRightTab('stats')}
            >
              Stats de la partie
            </button>
          </div>

          {rightTab === 'moves' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {keyMoments.length > 0 && (
                <div>
                  <div className="section-kicker" style={{ marginBottom: 6 }}>
                    Moments clés ({keyMoments.length})
                  </div>
                  <div className="chip-row">
                    {keyMoments.map((km) => (
                      <button
                        key={km.ply}
                        type="button"
                        className={`chip-btn ${ply === km.ply ? 'selected' : ''}`}
                        style={{ padding: '4px 10px', fontSize: '0.79rem' }}
                        onClick={() => setPly(km.ply)}
                      >
                        <span className="mono">
                          {km.moveNumber}
                          {km.color === 'w' ? '.' : '...'}
                          {formatSan(km.san, notationStyle)}
                        </span>{' '}
                        ({km.isMissedWin ? 'Gain manqué' : km.classification === 'blunder' ? 'Gaffe' : 'Erreur'})
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Active Move Detail Box */}
              {currentMove ? (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--border-stone)',
                    background: 'var(--bg-parchment)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong className="mono" style={{ fontSize: '1rem' }}>
                        {currentMove.moveNumber}
                        {currentMove.color === 'w' ? '.' : '...'}
                        {formatSan(currentMove.san, notationStyle)}
                      </strong>
                      <span className={classificationBadgeClass(currentMove.classification)}>
                        {formatClassificationLabel(
                          currentMove.classification,
                          currentMove.isMissedWin
                        )}
                      </span>
                      <span className="badge badge-neutral">
                        {formatPhaseLabel(currentMove.phase)}
                      </span>
                    </div>
                    <span className="mono" style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
                      Eval {formatEval(currentMove.evalBeforeCp, currentMove.mateBefore)} →{' '}
                      <strong>{formatEval(currentMove.evalAfterCp, currentMove.mateAfter)}</strong>
                    </span>
                  </div>

                  {currentMove.bestMoveSan && currentMove.uci !== currentMove.bestMoveUci && (
                    <div style={{ marginTop: 8, fontSize: '0.87rem' }}>
                      <strong>Meilleur coup Stockfish :</strong>{' '}
                      <span className="mono" style={{ color: 'var(--accent-felt)', fontWeight: 600 }}>
                        {formatSan(currentMove.bestMoveSan, notationStyle)}
                      </span>
                      {currentMove.pvSan.length > 1 && (
                        <span className="mono" style={{ color: 'var(--ink-secondary)', marginLeft: 8 }}>
                          (suite :{' '}
                          {currentMove.pvSan
                            .slice(0, 5)
                            .map((s) => formatSan(s, notationStyle))
                            .join(' ')}
                          )
                        </span>
                      )}
                    </div>
                  )}

                  {currentMove.timeSpentSeconds !== null && (
                    <div style={{ marginTop: 4, fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>
                      Temps passé : <span className="mono">{currentMove.timeSpentSeconds}s</span>
                      {currentMove.isImpulsiveBlunder && ' · Coup joué trop vite !'}
                      {currentMove.isZeitnot && ' · En manque de temps (zeitnot)'}
                    </div>
                  )}

                  {activeExplanation ? (
                    <div
                      style={{
                        marginTop: 10,
                        paddingTop: 10,
                        borderTop: '1px solid var(--border-stone)',
                        fontSize: '0.88rem',
                        lineHeight: 1.55,
                      }}
                    >
                      <strong style={{ color: 'var(--accent-felt)' }}>Coach Gemini : </strong>
                      {activeExplanation}
                    </div>
                  ) : (
                    <div style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={explainingPly === currentMove.ply || !settings?.hasGeminiKey}
                        onClick={() => void handleExplainMove(currentMove.ply)}
                      >
                        <Sparkles size={14} />
                        <span>
                          {explainingPly === currentMove.ply
                            ? 'Explication Gemini…'
                            : settings?.hasGeminiKey
                              ? 'Expliquer ce coup avec Gemini'
                              : 'Configurer clé Gemini pour expliquer'}
                        </span>
                      </button>
                      {explainError && (
                        <div style={{ color: 'var(--color-blunder)', fontSize: '0.8rem', marginTop: 6 }}>
                          {explainError}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="banner" style={{ fontSize: '0.86rem' }}>
                  <span>
                    Position initiale. Utilise les flèches du clavier (← / →) ou clique sur un coup ci-dessous.
                  </span>
                </div>
              )}

              {/* Move List */}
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
                          onClick={() => setPly(m.ply)}
                        >
                          <span className="mono">{formatSan(m.san, notationStyle)}</span>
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
            </div>
          )}

          {rightTab === 'chat' && (
            <CoachChat
              scopeType="game"
              scopeId={game.id}
              ply={ply}
              contextLabel={
                currentMove
                  ? `Coup ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'} ${formatSan(currentMove.san, notationStyle)} vs ${game.opponentUsername}`
                  : `Partie vs ${game.opponentUsername} (position initiale)`
              }
              suggestions={[
                'Pourquoi le coup affiché est-il bon ou mauvais ?',
                'Quel plan suivre dans cette position ?',
                'Quelle était la principale erreur de cette partie ?',
              ]}
              hasGeminiKey={Boolean(settings?.hasGeminiKey)}
              onOpenSettings={onOpenSettings}
            />
          )}

          {rightTab === 'stats' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Phase</th>
                    <th>Coups</th>
                    <th>Précision</th>
                    <th>Impréc. / Err. / Gaffes</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['Ouverture', game.phaseStats.opening],
                      ['Milieu de jeu', game.phaseStats.middlegame],
                      ['Finale', game.phaseStats.endgame],
                    ] as const
                  ).map(([label, p]) => (
                    <tr key={label}>
                      <td>
                        <strong>{label}</strong>
                      </td>
                      <td className="mono">{p.moves}</td>
                      <td className="mono">{p.accuracy !== null ? `${p.accuracy}%` : '—'}</td>
                      <td className="mono">
                        {p.inaccuracies} / {p.mistakes} / {p.blunders}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="grid-2">
                <div className="kpi-box">
                  <div className="kpi-label">Temps moyen / coup</div>
                  <div className="kpi-value" style={{ fontSize: '1.3rem' }}>
                    {game.avgTimeSpent !== null ? `${game.avgTimeSpent}s` : '—'}
                  </div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">Gaffes rapides / Zeitnot</div>
                  <div className="kpi-value" style={{ fontSize: '1.3rem' }}>
                    {game.impulsiveBlunders} / {game.zeitnotBlunders}
                  </div>
                </div>
              </div>

              <a
                href={game.url}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
                style={{ alignSelf: 'flex-start' }}
              >
                Ouvrir la partie sur Chess.com
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
