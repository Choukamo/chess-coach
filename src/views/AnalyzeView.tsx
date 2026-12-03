import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Play,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type {
  AnalysisFilters,
  AnalysisJobState,
  AppSettings,
  ChessComProfile,
  GameColorFilter,
  GameResultFilter,
  SessionSummary,
  TimePreset,
} from '../../shared/types';
import { api, subscribeToJob } from '../utils/api';

interface AnalyzeViewProps {
  settings: AppSettings | null;
  sessions: SessionSummary[];
  onAnalysisComplete: (sessionId: string) => void;
  onOpenSession: (sessionId: string) => void;
  onOpenSettings: () => void;
}

const COUNT_OPTIONS = [5, 10, 15, 20, 30];

export function AnalyzeView({
  settings,
  sessions,
  onAnalysisComplete,
  onOpenSession,
  onOpenSettings,
}: AnalyzeViewProps) {
  const [username, setUsername] = useState(settings?.defaultUsername ?? '');
  const [count, setCount] = useState(10);
  const [timePreset, setTimePreset] = useState<TimePreset>('5_and_10');
  const [color, setColor] = useState<GameColorFilter>('all');
  const [resultFilter, setResultFilter] = useState<GameResultFilter>('all');
  const [ratedOnly, setRatedOnly] = useState(false);
  const [depth, setDepth] = useState(settings?.defaultDepth ?? 12);

  const [profile, setProfile] = useState<ChessComProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [job, setJob] = useState<AnalysisJobState | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (settings?.defaultUsername && !username) {
      setUsername(settings.defaultUsername);
    }
    if (settings?.defaultDepth) {
      setDepth(settings.defaultDepth);
    }
  }, [settings?.defaultUsername, settings?.defaultDepth]);

  const checkProfile = async (nameToCheck?: string) => {
    const clean = (nameToCheck ?? username).trim();
    if (!clean) return;
    setProfileLoading(true);
    setProfileError(null);
    try {
      const p = await api.getChessComPlayer(clean);
      setProfile(p);
    } catch (err) {
      setProfile(null);
      setProfileError(err instanceof Error ? err.message : 'Profil introuvable.');
    } finally {
      setProfileLoading(false);
    }
  };

  useEffect(() => {
    if (!job) return;
    if (job.status === 'done' || job.status === 'error') return;

    const unsub = subscribeToJob(job.jobId, (nextState) => {
      setJob(nextState);
      if (nextState.status === 'done' && nextState.sessionId) {
        onAnalysisComplete(nextState.sessionId);
      }
    });

    return unsub;
  }, [job?.jobId]);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const clean = username.trim();
    if (!clean) {
      setSubmitError('Saisis ton pseudo Chess.com pour lancer l’analyse.');
      return;
    }

    const filters: AnalysisFilters = {
      username: clean,
      count,
      timePreset,
      color,
      resultFilter,
      ratedOnly,
      depth,
      generateAiReport: true,
    };

    try {
      const created = await api.startAnalysis(filters);
      setJob(created);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Impossible de démarrer l’analyse.');
    }
  };

  const isRunning = Boolean(
    job && (job.status === 'fetching' || job.status === 'analyzing' || job.status === 'ai_coaching')
  );
  const progressPct =
    job && job.totalGames > 0
      ? Math.min(
          100,
          Math.round(
            (job.completedGames / job.totalGames) * (job.status === 'ai_coaching' ? 94 : 90)
          )
        )
      : 10;

  return (
    <div>
      <header className="page-header">
        <div>
          <h1>Analyser mes parties Chess.com</h1>
          <p className="page-subtitle">
            Importe tes dernières parties, laisse Stockfish calculer chaque coup avec précision, puis obtiens un bilan sur-mesure par Gemini adapté à ton niveau.
          </p>
        </div>
      </header>

      {settings && !settings.hasGeminiKey && (
        <div className="banner warn" style={{ marginBottom: 20 }}>
          <div>
            <strong>Clé API Gemini non configurée</strong>
            <p style={{ fontSize: '0.86rem', marginTop: 3 }}>
              Stockfish analysera déjà tes parties et générera tes puzzles, mais le bilan de coaching IA et le chat nécessitent une clé gratuite Google AI Studio.
            </p>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={onOpenSettings}>
            Ajouter ma clé Gemini
          </button>
        </div>
      )}

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <form className="paper-card" onSubmit={handleStart}>
          <div className="section-header">
            <div>
              <div className="section-kicker">Configuration de session</div>
              <h2>Paramètres d’import</h2>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div className="field-group">
              <label className="field-label" htmlFor="chesscom-username">
                Pseudo Chess.com
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="chesscom-username"
                  type="text"
                  className="input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  onBlur={() => {
                    if (username.trim() && !profile) void checkProfile();
                  }}
                  placeholder="ex. MagnusCarlsen ou ton pseudo"
                  disabled={isRunning}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => void checkProfile()}
                  disabled={profileLoading || !username.trim() || isRunning}
                >
                  <UserCheck size={16} />
                  <span>{profileLoading ? '…' : 'Vérifier'}</span>
                </button>
              </div>
              {profileError && (
                <span style={{ fontSize: '0.82rem', color: 'var(--color-blunder)' }}>
                  {profileError}
                </span>
              )}
              {profile && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--accent-felt-tint)',
                    border: '1px solid rgba(37, 95, 62, 0.2)',
                    marginTop: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {profile.avatar && (
                      <img
                        src={profile.avatar}
                        alt={profile.username}
                        style={{ width: 34, height: 34, borderRadius: '50%', objectFit: 'cover' }}
                      />
                    )}
                    <div>
                      <strong style={{ fontSize: '0.9rem' }}>{profile.username}</strong>
                      <div style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)' }}>
                        Profil Chess.com vérifié
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 10, fontSize: '0.8rem' }} className="mono">
                    {profile.ratings.blitz && <span>Blitz {profile.ratings.blitz}</span>}
                    {profile.ratings.rapid && <span>Rapide {profile.ratings.rapid}</span>}
                    {profile.ratings.bullet && <span>Bullet {profile.ratings.bullet}</span>}
                  </div>
                </div>
              )}
            </div>

            <div className="field-group">
              <span className="field-label">Nombre de dernières parties</span>
              <div className="chip-row">
                {COUNT_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`chip-btn ${count === n ? 'selected' : ''}`}
                    onClick={() => setCount(n)}
                    disabled={isRunning}
                  >
                    {n} parties
                  </button>
                ))}
              </div>
            </div>

            <div className="field-group">
              <span className="field-label">Cadences</span>
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip-btn ${timePreset === '5_and_10' ? 'selected' : ''}`}
                  onClick={() => setTimePreset('5_and_10')}
                  disabled={isRunning}
                >
                  5 &amp; 10 min (recommandé)
                </button>
                <button
                  type="button"
                  className={`chip-btn ${timePreset === 'blitz_5' ? 'selected' : ''}`}
                  onClick={() => setTimePreset('blitz_5')}
                  disabled={isRunning}
                >
                  Blitz 5 min
                </button>
                <button
                  type="button"
                  className={`chip-btn ${timePreset === 'rapid_10' ? 'selected' : ''}`}
                  onClick={() => setTimePreset('rapid_10')}
                  disabled={isRunning}
                >
                  Rapide 10 min
                </button>
                <button
                  type="button"
                  className={`chip-btn ${timePreset === 'all' ? 'selected' : ''}`}
                  onClick={() => setTimePreset('all')}
                  disabled={isRunning}
                >
                  Toutes cadences
                </button>
              </div>
            </div>

            <div className="grid-2">
              <div className="field-group">
                <label className="field-label" htmlFor="filter-color">
                  Couleur
                </label>
                <select
                  id="filter-color"
                  className="select"
                  value={color}
                  onChange={(e) => setColor(e.target.value as GameColorFilter)}
                  disabled={isRunning}
                >
                  <option value="all">Blancs et Noirs</option>
                  <option value="white">Blancs uniquement</option>
                  <option value="black">Noirs uniquement</option>
                </select>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="filter-result">
                  Résultat
                </label>
                <select
                  id="filter-result"
                  className="select"
                  value={resultFilter}
                  onChange={(e) => setResultFilter(e.target.value as GameResultFilter)}
                  disabled={isRunning}
                >
                  <option value="all">Toutes les parties</option>
                  <option value="loss">Défaites uniquement</option>
                  <option value="win">Victoires uniquement</option>
                  <option value="draw">Nulles uniquement</option>
                </select>
              </div>
            </div>

            <div className="grid-2" style={{ alignItems: 'center' }}>
              <div className="field-group">
                <label className="field-label" htmlFor="filter-depth">
                  Précision Stockfish
                </label>
                <select
                  id="filter-depth"
                  className="select"
                  value={depth}
                  onChange={(e) => setDepth(Number(e.target.value))}
                  disabled={isRunning}
                >
                  <option value={10}>Rapide (prof. 10)</option>
                  <option value={12}>Équilibrée (prof. 12)</option>
                  <option value={15}>Approfondie (prof. 15)</option>
                </select>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  marginTop: 22,
                  cursor: 'pointer',
                  fontSize: '0.88rem',
                  fontWeight: 500,
                }}
              >
                <input
                  type="checkbox"
                  checked={ratedOnly}
                  onChange={(e) => setRatedOnly(e.target.checked)}
                  disabled={isRunning}
                />
                <span>Parties classées (rated) uniquement</span>
              </label>
            </div>

            {submitError && <div className="banner error">{submitError}</div>}

            <button
              type="submit"
              id="start-analysis-btn"
              className="btn btn-primary"
              disabled={isRunning}
              style={{ padding: '12px 18px', fontSize: '0.96rem' }}
            >
              <Play size={16} />
              <span>
                {isRunning
                  ? 'Analyse en cours…'
                  : `Analyser mes ${count} dernières parties`}
              </span>
            </button>
          </div>
        </form>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {job && (
            <div className="paper-card">
              <div className="section-header">
                <div>
                  <div className="section-kicker">Pipeline en direct</div>
                  <h2>Progression de l’analyse</h2>
                </div>
                {job.status === 'done' && (
                  <span className="badge badge-good">
                    <CheckCircle2 size={13} /> Terminé
                  </span>
                )}
                {job.status === 'error' && (
                  <span className="badge badge-blunder">
                    <AlertCircle size={13} /> Erreur
                  </span>
                )}
              </div>

              <div className="progress-track" style={{ marginBottom: 10 }}>
                <div
                  className="progress-fill"
                  style={{ width: `${job.status === 'done' ? 100 : progressPct}%` }}
                />
              </div>

              <p style={{ fontSize: '0.9rem', fontWeight: 500 }}>{job.message}</p>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 14,
                  marginTop: 10,
                  fontSize: '0.82rem',
                  color: 'var(--ink-secondary)',
                }}
              >
                <span className="mono">
                  {job.completedGames}/{job.totalGames} parties
                </span>
                {job.cachedHits > 0 && (
                  <span className="mono">{job.cachedHits} depuis le cache</span>
                )}
                {job.currentGameLabel && <span>{job.currentGameLabel}</span>}
              </div>

              {job.status === 'done' && job.sessionId && (
                <div style={{ marginTop: 14 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenSession(job.sessionId!)}
                  >
                    <Sparkles size={15} />
                    <span>Voir le bilan du Coach IA</span>
                    <ArrowRight size={15} />
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="paper-card">
            <div className="section-header">
              <div>
                <div className="section-kicker">Historique local</div>
                <h2>Sessions récentes</h2>
              </div>
            </div>

            {sessions.length === 0 ? (
              <p style={{ color: 'var(--ink-secondary)', fontSize: '0.9rem' }}>
                Aucune session enregistrée pour l’instant. Lance une première analyse à gauche pour obtenir ton bilan complet et tes puzzles personnels.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {sessions.slice(0, 6).map((s) => (
                  <div
                    key={s.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border-stone)',
                      background: 'var(--bg-parchment)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>
                        {s.username} · {s.gameCount} parties
                      </div>
                      <div
                        style={{
                          fontSize: '0.79rem',
                          color: 'var(--ink-secondary)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          marginTop: 2,
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Clock size={12} />
                          {new Date(s.createdAt).toLocaleDateString('fr-FR', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <span className="mono">Préc. {s.avgAccuracy}%</span>
                        <span className="mono">
                          {s.wins}V / {s.draws}N / {s.losses}D
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onOpenSession(s.id)}
                    >
                      Ouvrir
                      <ArrowRight size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
