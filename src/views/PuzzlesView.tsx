import { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  Lightbulb,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { Arrow } from 'react-chessboard';
import type { AppSettings, PuzzleItem, PuzzleStatus } from '../../shared/types';
import { ChessboardPanel } from '../components/ChessboardPanel';
import { api } from '../utils/api';
import {
  formatPhaseLabel,
  formatPuzzleTheme,
  formatSan,
} from '../utils/chessFormat';

interface PuzzlesViewProps {
  settings: AppSettings | null;
  onJumpToGameMove: (gameId: string, ply: number) => void;
  onPuzzlesChanged: () => void;
  onOpenSettings: () => void;
}

export function PuzzlesView({
  settings,
  onJumpToGameMove,
  onPuzzlesChanged,
  onOpenSettings,
}: PuzzlesViewProps) {
  const [puzzles, setPuzzles] = useState<PuzzleItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'todo' | PuzzleStatus | 'all'>('todo');
  const [phaseFilter, setPhaseFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Interactive board state for active puzzle
  const [boardFen, setBoardFen] = useState('');
  const [pvStep, setPvStep] = useState(0);
  const [feedback, setFeedback] = useState<'idle' | 'continue' | 'wrong' | 'solved'>('idle');
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  const notationStyle = settings?.notationStyle ?? 'international';

  const loadPuzzles = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const all = await api.listPuzzles({ status: 'all', phase: phaseFilter });
      setPuzzles(all);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erreur lors du chargement des puzzles.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPuzzles();
  }, [phaseFilter]);

  const filteredPuzzles = useMemo(() => {
    if (statusFilter === 'todo') {
      return puzzles.filter((p) => p.status === 'new' || p.status === 'retry');
    }
    if (statusFilter === 'all') return puzzles;
    return puzzles.filter((p) => p.status === statusFilter);
  }, [puzzles, statusFilter]);

  const currentPuzzle = filteredPuzzles[selectedIndex] ?? filteredPuzzles[0] ?? null;

  useEffect(() => {
    if (selectedIndex >= filteredPuzzles.length && filteredPuzzles.length > 0) {
      setSelectedIndex(0);
    }
  }, [filteredPuzzles.length, selectedIndex]);

  useEffect(() => {
    if (!currentPuzzle) return;
    setBoardFen(currentPuzzle.fen);
    setPvStep(0);
    setFeedback('idle');
    setHintLevel(0);
    setExplainError(null);
  }, [currentPuzzle?.id]);

  // Verify if multi-move PV continuation is clean and valid
  const hasTwoMoveSequence = useMemo(() => {
    if (!currentPuzzle || currentPuzzle.pvUci.length < 3) return false;
    try {
      const c = new Chess(currentPuzzle.fen);
      for (let i = 0; i < 3; i++) {
        const uci = currentPuzzle.pvUci[i];
        const m = c.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci.length > 4 ? uci[4] : undefined,
        });
        if (!m) return false;
      }
      return true;
    } catch {
      return false;
    }
  }, [currentPuzzle]);

  const handleMoveAttempt = (from: string, to: string): boolean => {
    if (!currentPuzzle || feedback === 'solved') return false;
    const expectedUci =
      pvStep === 0 ? currentPuzzle.bestMoveUci : currentPuzzle.pvUci[pvStep];
    if (!expectedUci) return false;

    const chess = new Chess(boardFen || currentPuzzle.fen);
    let moveObj;
    try {
      moveObj = chess.move({
        from,
        to,
        promotion: expectedUci.length > 4 ? expectedUci[4] : 'q',
      });
    } catch {
      return false;
    }
    if (!moveObj) return false;

    const playedUci = `${moveObj.from}${moveObj.to}${moveObj.promotion ?? ''}`;
    const matchesExact =
      playedUci === expectedUci ||
      (expectedUci.length === 4 && playedUci.startsWith(expectedUci));

    if (!matchesExact) {
      setFeedback('wrong');
      void api.recordPuzzleAttempt(currentPuzzle.id, false).then((updated) => {
        setPuzzles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        onPuzzlesChanged();
      });
      return false;
    }

    // Correct move!
    const nextFen = chess.fen();
    setBoardFen(nextFen);

    if (pvStep === 0 && hasTwoMoveSequence) {
      setFeedback('continue');
      const oppReply = currentPuzzle.pvUci[1];
      setTimeout(() => {
        try {
          const replyChess = new Chess(nextFen);
          const oppMove = replyChess.move({
            from: oppReply.slice(0, 2),
            to: oppReply.slice(2, 4),
            promotion: oppReply.length > 4 ? oppReply[4] : undefined,
          });
          if (oppMove) {
            setBoardFen(replyChess.fen());
            setPvStep(2);
          }
        } catch {
          setFeedback('solved');
        }
      }, 340);
      return true;
    }

    setFeedback('solved');
    void api.recordPuzzleAttempt(currentPuzzle.id, true).then((updated) => {
      setPuzzles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      onPuzzlesChanged();
    });
    return true;
  };

  const handleRetryReset = () => {
    if (!currentPuzzle) return;
    setBoardFen(currentPuzzle.fen);
    setPvStep(0);
    setFeedback('idle');
    setHintLevel(0);
  };

  const handleShowSolution = () => {
    if (!currentPuzzle) return;
    setHintLevel(2);
    try {
      const c = new Chess(currentPuzzle.fen);
      c.move({
        from: currentPuzzle.bestMoveUci.slice(0, 2),
        to: currentPuzzle.bestMoveUci.slice(2, 4),
        promotion: currentPuzzle.bestMoveUci.length > 4 ? currentPuzzle.bestMoveUci[4] : undefined,
      });
      setBoardFen(c.fen());
    } catch {
      // ignore
    }
    setFeedback('solved');
  };

  const handleExplainPuzzle = async () => {
    if (!currentPuzzle) return;
    setExplaining(true);
    setExplainError(null);
    try {
      const res = await api.explainPuzzle(currentPuzzle.id);
      setPuzzles((prev) =>
        prev.map((p) =>
          p.id === currentPuzzle.id ? { ...p, explanation: res.explanation } : p
        )
      );
    } catch (err) {
      setExplainError(err instanceof Error ? err.message : 'Erreur Gemini.');
    } finally {
      setExplaining(false);
    }
  };

  const highlightSquares = useMemo(() => {
    if (!currentPuzzle) return {};
    const styles: Record<string, React.CSSProperties> = {};
    if (pvStep === 0 && currentPuzzle.lastMoveFrom && currentPuzzle.lastMoveTo) {
      styles[currentPuzzle.lastMoveFrom] = { backgroundColor: 'rgba(218, 179, 75, 0.28)' };
      styles[currentPuzzle.lastMoveTo] = { backgroundColor: 'rgba(218, 179, 75, 0.42)' };
    }
    if (hintLevel >= 1 && feedback !== 'solved') {
      const expected =
        pvStep === 0 ? currentPuzzle.bestMoveUci : currentPuzzle.pvUci[pvStep];
      if (expected && expected.length >= 2) {
        styles[expected.slice(0, 2)] = {
          backgroundColor: 'rgba(37, 95, 62, 0.42)',
          boxShadow: 'inset 0 0 0 3px #255F3E',
        };
      }
    }
    return styles;
  }, [currentPuzzle, pvStep, hintLevel, feedback]);

  const arrows: Arrow[] = useMemo(() => {
    if (!currentPuzzle || hintLevel < 2) return [];
    return [
      {
        startSquare: currentPuzzle.bestMoveUci.slice(0, 2),
        endSquare: currentPuzzle.bestMoveUci.slice(2, 4),
        color: 'rgba(37, 95, 62, 0.88)',
      },
    ];
  }, [currentPuzzle, hintLevel]);

  const todoCount = puzzles.filter((p) => p.status === 'new' || p.status === 'retry').length;
  const solvedCount = puzzles.filter((p) => p.status === 'solved').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Mes Puzzles personnalisés</h1>
          <p className="page-subtitle">
            Chaque exercice provient directement d’une gaffe ou d’un gain manqué de tes propres parties Chess.com. Trouve le coup manqué en partie !
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="badge badge-neutral mono">
            {todoCount} à travailler · {solvedCount} résolus
          </span>
        </div>
      </header>

      <div className="paper-card compact" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="chip-row">
          {(
            [
              ['todo', `À faire (${todoCount})`],
              ['solved', `Résolus (${solvedCount})`],
              ['all', `Tous (${puzzles.length})`],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`chip-btn ${statusFilter === val ? 'selected' : ''}`}
              onClick={() => {
                setStatusFilter(val);
                setSelectedIndex(0);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          className="select"
          style={{ width: 'auto', minWidth: 180 }}
          value={phaseFilter}
          onChange={(e) => {
            setPhaseFilter(e.target.value);
            setSelectedIndex(0);
          }}
          aria-label="Filtrer par phase"
        >
          <option value="all">Toutes les phases</option>
          <option value="opening">Ouverture</option>
          <option value="middlegame">Milieu de jeu</option>
          <option value="endgame">Finale</option>
        </select>
      </div>

      {loading ? (
        <div className="paper-card empty-state">
          <p>Chargement de tes puzzles…</p>
        </div>
      ) : loadError ? (
        <div className="banner error">
          <span>{loadError}</span>
          <button type="button" className="btn btn-sm" onClick={() => void loadPuzzles()}>
            Réessayer
          </button>
        </div>
      ) : !currentPuzzle ? (
        <div className="paper-card empty-state">
          <h2>Aucun puzzle dans cette catégorie</h2>
          <p>
            {puzzles.length === 0
              ? 'Lance une analyse de tes parties dans « Analyser » pour générer automatiquement tes premiers exercices.'
              : 'Bravo ! Tous tes puzzles filtrés sont terminés. Change le filtre ci-dessus pour les revoir.'}
          </p>
        </div>
      ) : (
        <div className="review-layout">
          <div>
            <div className="player-strip" style={{ marginBottom: 8 }}>
              <span className="player-strip-name">
                <span className={`color-square ${currentPuzzle.playerColor}`} />
                <span>
                  Trait aux{' '}
                  <strong>{currentPuzzle.playerColor === 'w' ? 'Blancs' : 'Noirs'}</strong> — Coup{' '}
                  {currentPuzzle.moveNumber}
                </span>
              </span>
              <span className="badge badge-neutral">
                {formatPuzzleTheme(currentPuzzle.theme)}
              </span>
            </div>

            <ChessboardPanel
              boardId={`puzzle-board-${currentPuzzle.id}`}
              fen={boardFen || currentPuzzle.fen}
              orientation={currentPuzzle.playerColor === 'w' ? 'white' : 'black'}
              arrows={arrows}
              highlightSquares={highlightSquares}
              interactive={feedback !== 'solved'}
              onMoveAttempt={handleMoveAttempt}
            />

            <div className="board-controls">
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={selectedIndex === 0}
                  onClick={() => setSelectedIndex((i) => Math.max(0, i - 1))}
                >
                  Précédent
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={selectedIndex >= filteredPuzzles.length - 1}
                  onClick={() =>
                    setSelectedIndex((i) => Math.min(filteredPuzzles.length - 1, i + 1))
                  }
                >
                  Suivant ({selectedIndex + 1}/{filteredPuzzles.length})
                </button>
              </div>

              <button type="button" className="btn btn-sm" onClick={handleRetryReset}>
                <RotateCcw size={14} />
                <span>Réessayer</span>
              </button>
            </div>
          </div>

          <div className="paper-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <div className="section-kicker">
                {currentPuzzle.openingName} · {formatPhaseLabel(currentPuzzle.phase)}
              </div>
              <h2 style={{ marginTop: 4 }}>
                Partie contre {currentPuzzle.opponentUsername} ({currentPuzzle.gameDate})
              </h2>
              <p style={{ fontSize: '0.88rem', color: 'var(--ink-secondary)', marginTop: 6 }}>
                En partie, tu avais joué{' '}
                <strong className="mono" style={{ color: 'var(--color-blunder)' }}>
                  {formatSan(currentPuzzle.playedMoveSan, notationStyle)}
                </strong>{' '}
                (perte de {currentPuzzle.winPctLoss}% de chances de gain). Trouve le meilleur coup sur l’échiquier !
              </p>
            </div>

            {feedback === 'idle' && (
              <div className="banner">
                <span>Déplace une pièce sur l’échiquier (glisser-déposer ou clic-clic).</span>
              </div>
            )}

            {feedback === 'continue' && (
              <div className="banner success">
                <span>Bien vu ! Trouve la suite pour concrétiser l’avantage…</span>
              </div>
            )}

            {feedback === 'wrong' && (
              <div className="banner error">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <XCircle size={16} />
                  Ce n’est pas le coup le plus précis. Essaie encore ou demande un indice !
                </span>
              </div>
            )}

            {feedback === 'solved' && (
              <div className="banner success">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700 }}>
                    <CheckCircle2 size={16} />
                    <span>
                      Solution :{' '}
                      <span className="mono">
                        {formatSan(currentPuzzle.bestMoveSan, notationStyle)}
                      </span>
                    </span>
                  </div>
                  {currentPuzzle.pvSan.length > 1 && (
                    <div className="mono" style={{ fontSize: '0.82rem', marginTop: 4 }}>
                      Suite Stockfish :{' '}
                      {currentPuzzle.pvSan
                        .slice(0, 5)
                        .map((s) => formatSan(s, notationStyle))
                        .join(' ')}
                    </div>
                  )}
                </div>
                {selectedIndex < filteredPuzzles.length - 1 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => setSelectedIndex((i) => i + 1)}
                  >
                    Suivant <ArrowRight size={14} />
                  </button>
                )}
              </div>
            )}

            <div className="chip-row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setHintLevel(1)}
                disabled={feedback === 'solved'}
              >
                <Lightbulb size={14} />
                <span>Indice : pièce à jouer</span>
              </button>

              <button
                type="button"
                className="btn btn-sm"
                onClick={handleShowSolution}
                disabled={feedback === 'solved'}
              >
                <Eye size={14} />
                <span>Voir la solution</span>
              </button>

              <button
                type="button"
                className="btn btn-sm"
                onClick={
                  settings?.hasGeminiKey ? () => void handleExplainPuzzle() : onOpenSettings
                }
                disabled={explaining}
              >
                <Sparkles size={14} />
                <span>
                  {explaining
                    ? 'Explication Gemini…'
                    : settings?.hasGeminiKey
                      ? 'Explication du Coach IA'
                      : 'Configurer clé Gemini'}
                </span>
              </button>
            </div>

            {explainError && <div className="banner error">{explainError}</div>}

            {currentPuzzle.explanation && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-parchment)',
                  border: '1px solid var(--border-stone)',
                  fontSize: '0.9rem',
                  lineHeight: 1.58,
                }}
              >
                <strong style={{ color: 'var(--accent-felt)' }}>Explication du Coach : </strong>
                {currentPuzzle.explanation}
              </div>
            )}

            <div
              style={{
                borderTop: '1px solid var(--border-stone)',
                paddingTop: 12,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <span className="mono" style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                Tentatives : {currentPuzzle.attempts} · Réussites : {currentPuzzle.solvedCount}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onJumpToGameMove(currentPuzzle.gameId, currentPuzzle.ply)}
              >
                <span>Revoir dans la partie</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
