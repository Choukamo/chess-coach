import { useEffect, useMemo, useRef, useState } from 'react';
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
import { CoachAvatar } from '../components/CoachAvatar';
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
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [boardFen, setBoardFen] = useState('');
  const [pvStep, setPvStep] = useState(0);
  const [feedback, setFeedback] = useState<'idle' | 'continue' | 'wrong' | 'solved'>('idle');
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);
  const autoExplainedPuzzles = useRef<Set<string>>(new Set());

  const notationStyle = settings?.notationStyle ?? 'international';

  const loadPuzzles = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const all = await api.listPuzzles({ status: 'all' });
      setPuzzles(all);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erreur lors du chargement des puzzles.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPuzzles();
  }, []);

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

  // Auto-explain puzzle with Gemini once solved if missing and key configured
  useEffect(() => {
    if (
      feedback === 'solved' &&
      currentPuzzle &&
      !currentPuzzle.explanation &&
      settings?.hasGeminiKey &&
      !autoExplainedPuzzles.current.has(currentPuzzle.id)
    ) {
      autoExplainedPuzzles.current.add(currentPuzzle.id);
      void handleExplainPuzzle();
    }
  }, [feedback, currentPuzzle?.id]);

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
      }, 320);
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
      styles[currentPuzzle.lastMoveFrom] = { backgroundColor: 'rgba(245, 246, 130, 0.36)' };
      styles[currentPuzzle.lastMoveTo] = { backgroundColor: 'rgba(245, 246, 130, 0.52)' };
    }
    if (hintLevel >= 1 && feedback !== 'solved') {
      const expected =
        pvStep === 0 ? currentPuzzle.bestMoveUci : currentPuzzle.pvUci[pvStep];
      if (expected && expected.length >= 2) {
        styles[expected.slice(0, 2)] = {
          backgroundColor: 'rgba(129, 182, 76, 0.55)',
          boxShadow: 'inset 0 0 0 3px #81B64C',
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
        color: 'rgba(129, 182, 76, 0.92)',
      },
    ];
  }, [currentPuzzle, hintLevel]);

  const todoCount = puzzles.filter((p) => p.status === 'new' || p.status === 'retry').length;
  const solvedCount = puzzles.filter((p) => p.status === 'solved').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Rejouer mes erreurs</h1>
          <p className="page-subtitle">
            Chaque exercice vient d’une de tes vraies parties. Trouve le meilleur coup sur l’échiquier !
          </p>
        </div>

        <div className="chip-row">
          {(
            [
              ['todo', `À faire (${todoCount})`],
              ['solved', `Réussis (${solvedCount})`],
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
      </header>

      {loading ? (
        <div className="chess-card empty-state">
          <p>Chargement de tes exercices…</p>
        </div>
      ) : loadError ? (
        <div className="banner error">
          <span>{loadError}</span>
          <button type="button" className="btn btn-sm" onClick={() => void loadPuzzles()}>
            Réessayer
          </button>
        </div>
      ) : !currentPuzzle ? (
        <div className="chess-card empty-state">
          <h2>Aucun exercice disponible ici</h2>
          <p>
            {puzzles.length === 0
              ? 'Lance une analyse dans « Mon Coach » pour générer tes premiers exercices à partir de tes parties.'
              : 'Bravo ! Tu as réussi tous les exercices de cette liste.'}
          </p>
        </div>
      ) : (
        <div className="review-layout">
          <div>
            <div className="player-strip" style={{ marginBottom: 8 }}>
              <span className="player-strip-name">
                <span className={`color-square ${currentPuzzle.playerColor}`} />
                <span>
                  À toi de jouer (<strong>{currentPuzzle.playerColor === 'w' ? 'Blancs' : 'Noirs'}</strong>) · Coup{' '}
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
                  ← Précédent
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
                <span>Recommencer</span>
              </button>
            </div>
          </div>

          <div className="chess-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <div className="section-kicker">
                {currentPuzzle.openingName} · {formatPhaseLabel(currentPuzzle.phase)}
              </div>
              <h2 style={{ marginTop: 4 }}>
                Contre {currentPuzzle.opponentUsername} ({currentPuzzle.gameDate})
              </h2>
            </div>

            <div className="coach-bubble-wrap">
              <CoachAvatar size="md" />
              <div className="coach-bubble">
                {feedback === 'idle' && (
                  <p>
                    En partie, tu avais joué{' '}
                    <strong className="mono" style={{ color: '#C53B2B' }}>
                      {formatSan(currentPuzzle.playedMoveSan, notationStyle)}
                    </strong>
                    . Déplace une pièce sur l’échiquier pour trouver le bien meilleur coup !
                  </p>
                )}

                {feedback === 'continue' && (
                  <p style={{ color: '#2E7D4F', fontWeight: 600 }}>
                    Bien vu ! Trouve maintenant le coup suivant pour conclure.
                  </p>
                )}

                {feedback === 'wrong' && (
                  <p style={{ color: '#C53B2B', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <XCircle size={16} />
                    <span>Ce n’est pas le meilleur coup ici. Réessaie ou clique sur « Indice » !</span>
                  </p>
                )}

                {feedback === 'solved' && (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, color: '#2E7D4F' }}>
                      <CheckCircle2 size={17} />
                      <span>
                        Bravo ! La bonne suite était{' '}
                        <span className="mono">
                          {formatSan(currentPuzzle.bestMoveSan, notationStyle)}
                        </span>
                      </span>
                    </div>
                    {currentPuzzle.explanation ? (
                      <p style={{ marginTop: 8 }}>{currentPuzzle.explanation}</p>
                    ) : explaining ? (
                      <p style={{ marginTop: 8, color: '#5C564E' }}>
                        Le Coach prépare l’explication…
                      </p>
                    ) : null}
                  </div>
                )}

                <div className="coach-bubble-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ background: '#EFEDE9', color: '#302E2B' }}
                    onClick={() => setHintLevel(1)}
                    disabled={feedback === 'solved'}
                  >
                    <Lightbulb size={14} />
                    <span>Indice</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ background: '#EFEDE9', color: '#302E2B' }}
                    onClick={handleShowSolution}
                    disabled={feedback === 'solved'}
                  >
                    <Eye size={14} />
                    <span>Voir la solution</span>
                  </button>

                  {feedback === 'solved' && !currentPuzzle.explanation && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ background: '#EFEDE9', color: '#302E2B' }}
                      onClick={
                        settings?.hasGeminiKey ? () => void handleExplainPuzzle() : onOpenSettings
                      }
                      disabled={explaining}
                    >
                      <Sparkles size={14} />
                      <span>
                        {settings?.hasGeminiKey ? 'Expliquer pourquoi' : 'Activer l’explication IA'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {explainError && <div className="banner error">{explainError}</div>}

            {feedback === 'solved' && selectedIndex < filteredPuzzles.length - 1 && (
              <button
                type="button"
                className="btn btn-chess"
                onClick={() => setSelectedIndex((i) => i + 1)}
              >
                <span>Exercice suivant</span>
                <ArrowRight size={16} />
              </button>
            )}

            <div
              style={{
                paddingTop: 12,
                borderTop: '1px solid var(--divider)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <span className="mono" style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                Réussites : {currentPuzzle.solvedCount} / {currentPuzzle.attempts} essais
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onJumpToGameMove(currentPuzzle.gameId, currentPuzzle.ply)}
              >
                <span>Revoir la partie complète</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
