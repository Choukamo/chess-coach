import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Target,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AnalysisFilters,
  AnalysisJobState,
  AppSettings,
  ChessComProfile,
  GameColorFilter,
  GameResultFilter,
  SessionDetail,
  SessionSummary,
  TimePreset,
} from '../../shared/types';
import { CoachAvatar } from '../components/CoachAvatar';
import { CoachChat } from '../components/CoachChat';
import { api, subscribeToJob } from '../utils/api';
import { formatPhaseLabel, formatSan } from '../utils/chessFormat';

interface CoachHomeViewProps {
  settings: AppSettings | null;
  sessions: SessionSummary[];
  activeSession: SessionDetail | null;
  onAnalysisComplete: (sessionId: string) => Promise<void>;
  onSelectSession: (sessionId: string) => Promise<void>;
  onStartGuidedReview: () => void;
  onJumpToMove: (gameId: string, ply: number) => void;
  onOpenSettings: () => void;
  onRegenerateReport: (sessionId: string) => Promise<void>;
}

const COUNT_OPTIONS = [1, 5, 10, 20];

export function CoachHomeView({
  settings,
  sessions,
  activeSession,
  onAnalysisComplete,
  onSelectSession,
  onStartGuidedReview,
  onJumpToMove,
  onOpenSettings,
  onRegenerateReport,
}: CoachHomeViewProps) {
  const [showNewForm, setShowNewForm] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showDetailedStats, setShowDetailedStats] = useState(false);

  const [username, setUsername] = useState(settings?.defaultUsername ?? '');
  const [count, setCount] = useState(10);
  const [timePreset, setTimePreset] = useState<TimePreset>('5_and_10');
  const [color, setColor] = useState<GameColorFilter>('all');
  const [resultFilter, setResultFilter] = useState<GameResultFilter>('all');
  const [ratedOnly, setRatedOnly] = useState(false);
  const [depth, setDepth] = useState(settings?.defaultDepth ?? 10);

  const [profile, setProfile] = useState<ChessComProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [job, setJob] = useState<AnalysisJobState | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);

  const notationStyle = settings?.notationStyle ?? 'plain_french';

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
      setProfileError(err instanceof Error ? err.message : 'Pseudo introuvable.');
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
        void onAnalysisComplete(nextState.sessionId).then(() => {
          setShowNewForm(false);
          setJob(null);
        });
      }
    });

    return unsub;
  }, [job?.jobId]);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const clean = username.trim();
    if (!clean) {
      setSubmitError('Saisis ton pseudo Chess.com pour commencer.');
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

  const handleRegenerate = async () => {
    if (!activeSession) return;
    setRegenerating(true);
    setRegenError(null);
    try {
      await onRegenerateReport(activeSession.id);
    } catch (err) {
      setRegenError(err instanceof Error ? err.message : 'Erreur lors de la régénération.');
    } finally {
      setRegenerating(false);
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
      : 12;

  const coachScopeId =
    (activeSession?.username || settings?.defaultUsername || 'general')
      .trim()
      .toLowerCase() || 'general';
  const hasAnalyzedHistory = Boolean(activeSession || sessions.length > 0);

  const mainCoachChatCard = (
    <section className="chess-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <CoachAvatar size="sm" />
        <div>
          <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Parler avec ton Coach</h2>
          <p style={{ margin: '2px 0 0', fontSize: '0.84rem', color: 'var(--ink-secondary)' }}>
            {hasAnalyzedHistory
              ? 'S’appuie sur tes dernières parties analysées et ta manière de jouer pour te donner des conseils précis.'
              : 'Pose tes questions sur les échecs (analyse au moins 1 partie pour des conseils basés sur ton jeu).'}
          </p>
        </div>
      </div>

      <CoachChat
        scopeType="coach"
        scopeId={coachScopeId}
        contextLabel="tes dernières parties et ta façon de jouer"
        placeholder="Pose ta question au Coach (ex : comment éviter de perdre mes pièces ?)…"
        costNote="1 requête IA par message"
        suggestions={
          activeSession?.comparison
            ? [
                'Sur quoi je me suis amélioré depuis avant ?',
                'Quelles erreurs je fais encore comme avant ?',
                'Quelles astuces simples pour mes prochaines parties ?',
                'Comment mieux jouer mes ouvertures ?',
              ]
            : [
                'Comment corriger mon plus gros défaut ?',
                'Quelles astuces simples pour mes prochaines parties ?',
                'Pourquoi je perds dans mes dernières parties ?',
                'Comment mieux jouer mes ouvertures ?',
              ]
        }
        hasGeminiKey={Boolean(settings?.hasGeminiKey)}
        onOpenSettings={onOpenSettings}
      />
    </section>
  );

  // ==========================================
  // Vue 1 : Lancement d'analyse simple & guidé
  // ==========================================
  if (!activeSession || showNewForm || isRunning) {
    return (
      <div style={{ maxWidth: 680, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
        {activeSession && !isRunning && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowNewForm(false)}
            >
              ← Revenir au dernier bilan
            </button>
          </div>
        )}

        <div className="coach-bubble-wrap">
          <CoachAvatar size="lg" />
          <div className="coach-bubble">
            <strong>Salut ! Je suis ton Coach d’échecs.</strong>
            <p style={{ marginTop: 4 }}>
              Donne-moi ton pseudo Chess.com et le nombre de parties à regarder : je repère tes vraies erreurs et je te montre simplement comment ne plus les refaire.
            </p>
          </div>
        </div>

        {settings && !settings.hasGeminiKey && (
          <div className="banner warn">
            <div>
              <strong>Pense à ajouter ta clé Gemini gratuite</strong>
              <p style={{ fontSize: '0.84rem', marginTop: 2 }}>
                Sans clé, je repère tes erreurs avec le moteur mais je ne peux pas encore te les expliquer en français.
              </p>
            </div>
            <button type="button" className="btn btn-sm btn-primary" onClick={onOpenSettings}>
              Ajouter ma clé
            </button>
          </div>
        )}

        {isRunning && job ? (
          <div className="chess-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2>Analyse en cours…</h2>
              <span className="mono" style={{ color: 'var(--chess-green)', fontWeight: 700 }}>
                {job.completedGames}/{job.totalGames} parties
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <p style={{ color: 'var(--ink-secondary)', fontSize: '0.92rem' }}>{job.message}</p>
          </div>
        ) : (
          <form className="chess-card" onSubmit={handleStart} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div className="field-group">
              <label className="field-label" htmlFor="chesscom-username">
                Ton pseudo Chess.com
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
                  placeholder="ex. MonPseudoChess"
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => void checkProfile()}
                  disabled={profileLoading || !username.trim()}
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
                    background: 'var(--chess-green-soft)',
                    marginTop: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {profile.avatar && (
                      <img
                        src={profile.avatar}
                        alt={profile.username}
                        style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }}
                      />
                    )}
                    <strong style={{ fontSize: '0.92rem' }}>{profile.username}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: 10, fontSize: '0.8rem' }} className="mono">
                    {profile.ratings.blitz && <span>Blitz {profile.ratings.blitz}</span>}
                    {profile.ratings.rapid && <span>Rapide {profile.ratings.rapid}</span>}
                  </div>
                </div>
              )}
            </div>

            <div className="field-group">
              <span className="field-label">Combien de dernières parties analyser ?</span>
              <div className="chip-row">
                {COUNT_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`chip-btn ${count === n ? 'selected' : ''}`}
                    onClick={() => setCount(n)}
                  >
                    {n === 1 ? '1 partie (ma dernière)' : `${n} parties`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setShowAdvanced((v) => !v)}
                style={{ paddingLeft: 4 }}
              >
                <SlidersHorizontal size={14} />
                <span>Plus d’options (cadence, couleur…)</span>
                {showAdvanced ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>

              {showAdvanced && (
                <div
                  style={{
                    marginTop: 12,
                    padding: 14,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-elevated)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 14,
                  }}
                >
                  <div className="field-group">
                    <span className="field-label">Cadences</span>
                    <div className="chip-row">
                      {(
                        [
                          ['5_and_10', '5 & 10 min'],
                          ['blitz_5', 'Blitz 5 min'],
                          ['rapid_10', 'Rapide 10 min'],
                          ['all', 'Toutes'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={`chip-btn ${timePreset === val ? 'selected' : ''}`}
                          onClick={() => setTimePreset(val)}
                        >
                          {label}
                        </button>
                      ))}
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
                      >
                        <option value="all">Toutes les parties</option>
                        <option value="loss">Défaites uniquement</option>
                        <option value="win">Victoires uniquement</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid-2" style={{ alignItems: 'center' }}>
                    <div className="field-group">
                      <label className="field-label" htmlFor="filter-depth">
                        Vitesse d’analyse
                      </label>
                      <select
                        id="filter-depth"
                        className="select"
                        value={depth}
                        onChange={(e) => setDepth(Number(e.target.value))}
                      >
                        <option value={10}>Rapide (recommandée)</option>
                        <option value={12}>Équilibrée</option>
                        <option value={14}>Approfondie</option>
                      </select>
                    </div>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        marginTop: 22,
                        cursor: 'pointer',
                        fontSize: '0.86rem',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={ratedOnly}
                        onChange={(e) => setRatedOnly(e.target.checked)}
                      />
                      <span>Parties classées uniquement</span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            {job?.status === 'error' && (
              <div className="banner error">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <AlertCircle size={16} />
                  {job.error ?? job.message}
                </span>
              </div>
            )}

            {submitError && <div className="banner error">{submitError}</div>}

            <button
              type="submit"
              id="start-analysis-btn"
              className="btn btn-chess"
              style={{ fontSize: '1rem', padding: '13px 20px' }}
            >
              {count === 1
                ? 'Analyser ma dernière partie'
                : `Analyser mes ${count} dernières parties`}
            </button>
            <p
              style={{
                fontSize: '0.8rem',
                color: 'var(--ink-muted)',
                textAlign: 'center',
                marginTop: -8,
              }}
            >
              1 seule requête Gemini pour le bilan · 0 requête en parcourant tes coups
            </p>
          </form>
        )}

        {sessions.length > 0 && !isRunning && (
          <div className="chess-card compact">
            <div className="section-kicker" style={{ marginBottom: 8 }}>
              Analyses précédentes
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {sessions.slice(0, 4).map((s) => (
                <div
                  key={s.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '9px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-elevated)',
                  }}
                >
                  <div>
                    <strong style={{ fontSize: '0.9rem' }}>
                      {s.username} · {s.gameCount} parties
                    </strong>
                    <div style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)' }}>
                      {new Date(s.createdAt).toLocaleDateString('fr-FR', {
                        day: '2-digit',
                        month: 'short',
                      })}{' '}
                      · {s.wins}V / {s.draws}N / {s.losses}D · {s.avgAccuracy}% précision
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      void onSelectSession(s.id).then(() => setShowNewForm(false));
                    }}
                  >
                    Voir <ArrowRight size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {!isRunning && mainCoachChatCard}
      </div>
    );
  }

  // ==========================================
  // Vue 2 : Bilan du Coach (simple, visuel, guidé)
  // ==========================================
  const { stats, report, comparison } = activeSession;
  const totalReviewableErrors = stats.criticalMoments.length;

  const phaseChartData = [
    { phase: 'Début', precision: stats.phaseStats.opening.accuracy ?? 0 },
    { phase: 'Milieu', precision: stats.phaseStats.middlegame.accuracy ?? 0 },
    { phase: 'Fin', precision: stats.phaseStats.endgame.accuracy ?? 0 },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Bilan de {activeSession.username}</h1>
          <p className="page-subtitle">
            {activeSession.gameCount} dernières parties analysées · Elo moyen {activeSession.avgElo}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {sessions.length > 1 && (
            <select
              className="select"
              style={{ width: 'auto', minWidth: 200 }}
              value={activeSession.id}
              onChange={(e) => void onSelectSession(e.target.value)}
              aria-label="Choisir une analyse"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.username} · {s.gameCount} parties (
                  {new Date(s.createdAt).toLocaleDateString('fr-FR', {
                    day: '2-digit',
                    month: 'short',
                  })}
                  )
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            id="new-analysis-btn"
            className="btn btn-sm"
            onClick={() => setShowNewForm(true)}
          >
            <Plus size={15} />
            <span>Nouvelle analyse</span>
          </button>
        </div>
      </header>

      {(activeSession.errorMessage || regenError) && (
        <div className="banner warn">
          <div>
            <strong>Explications IA en attente</strong>
            <p style={{ fontSize: '0.84rem', marginTop: 2 }}>
              {regenError ?? activeSession.errorMessage}
            </p>
          </div>
          {!settings?.hasGeminiKey ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={onOpenSettings}>
              Ajouter ma clé Gemini
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleRegenerate}
              disabled={regenerating}
            >
              <RefreshCw size={14} />
              <span>{regenerating ? 'Génération…' : 'Générer le bilan IA'}</span>
            </button>
          )}
        </div>
      )}

      {/* Bulle Héro du Coach */}
      <div className="coach-bubble-wrap">
        <CoachAvatar size="lg" />
        <div className="coach-bubble">
          {report ? (
            <>
              <p>{report.summary}</p>
              <div className="coach-bubble-actions">
                <button
                  type="button"
                  id="start-guided-review-btn"
                  className="btn btn-chess"
                  onClick={onStartGuidedReview}
                >
                  <span>Revoir mes vraies erreurs sur l’échiquier</span>
                  <ArrowRight size={16} />
                </button>
                {settings?.hasGeminiKey && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ background: '#EFEDE9', color: '#302E2B' }}
                    onClick={handleRegenerate}
                    disabled={regenerating}
                  >
                    <RefreshCw size={13} />
                    <span>{regenerating ? 'Actualisation…' : 'Actualiser'}</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <strong>Tes parties ont été analysées !</strong>
              <p style={{ marginTop: 4 }}>
                Sur ces {activeSession.gameCount} parties ({stats.wins} victoires, {stats.draws} nulles,{' '}
                {stats.losses} défaites), ta précision moyenne est de <strong>{stats.avgAccuracy}%</strong> et j’ai repéré{' '}
                <strong>{totalReviewableErrors} erreurs importantes</strong> à revoir ensemble sur l’échiquier.
              </p>
              <div className="coach-bubble-actions">
                <button
                  type="button"
                  id="start-guided-review-btn"
                  className="btn btn-chess"
                  onClick={onStartGuidedReview}
                >
                  <span>Revoir mes vraies erreurs sur l’échiquier</span>
                  <ArrowRight size={16} />
                </button>
                {settings?.hasGeminiKey && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ background: '#EFEDE9', color: '#302E2B' }}
                    onClick={handleRegenerate}
                    disabled={regenerating}
                  >
                    <Sparkles size={13} />
                    <span>{regenerating ? 'Génération…' : 'Générer le bilan IA'}</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* 3 Chiffres simples */}
      <section className="grid-3">
        <div className="kpi-box">
          <div className="kpi-label">Précision moyenne</div>
          <div className="kpi-value">{stats.avgAccuracy}%</div>
          <div className="kpi-sub">
            Blancs {stats.colorStats.white.avgAccuracy ?? '—'}% · Noirs{' '}
            {stats.colorStats.black.avgAccuracy ?? '—'}%
            {comparison && comparison.deltas.accuracy !== 0 && (
              <div
                style={{
                  marginTop: 4,
                  fontWeight: 700,
                  color: comparison.deltas.accuracy > 0 ? '#a6db6c' : '#ff9d8f',
                }}
              >
                {comparison.deltas.accuracy > 0 ? '+' : ''}
                {comparison.deltas.accuracy}% vs avant
              </div>
            )}
          </div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Tes résultats</div>
          <div className="kpi-value">
            {stats.wins}V · {stats.draws}N · {stats.losses}D
          </div>
          <div className="kpi-sub">
            {stats.winRate}% de victoires
            {comparison && comparison.deltas.elo !== 0 && (
              <span>
                {' '}
                · Elo {comparison.deltas.elo > 0 ? '+' : ''}
                {comparison.deltas.elo}
              </span>
            )}
          </div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Erreurs à revoir</div>
          <div className="kpi-value" style={{ color: 'var(--color-mistake)' }}>
            {totalReviewableErrors}
          </div>
          <div className="kpi-sub">
            {stats.avgBlundersPerGame} gaffe{stats.avgBlundersPerGame > 1 ? 's' : ''} / partie en moyenne
            {comparison && comparison.deltas.blundersPerGame !== 0 && (
              <div
                style={{
                  marginTop: 4,
                  fontWeight: 700,
                  color: comparison.deltas.blundersPerGame < 0 ? '#a6db6c' : '#ff9d8f',
                }}
              >
                {comparison.deltas.blundersPerGame > 0 ? '+' : ''}
                {comparison.deltas.blundersPerGame} / partie vs avant
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Évolution par rapport à l'analyse précédente */}
      {comparison && (() => {
        const prevDate = new Date(comparison.previousCreatedAt).toLocaleDateString('fr-FR', {
          day: '2-digit',
          month: 'short',
        });
        const improvedList = report?.progressSinceLast?.improved?.length
          ? report.progressSinceLast.improved
          : comparison.autoImproved;
        const stillList = report?.progressSinceLast?.stillToWorkOn?.length
          ? report.progressSinceLast.stillToWorkOn
          : comparison.autoStillPresent;

        return (
          <section className="chess-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="section-header" style={{ marginBottom: 0 }}>
              <div>
                <div className="section-kicker" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <TrendingUp size={15} />
                  <span>Suivi de ta progression</span>
                </div>
                <h2 style={{ marginTop: 2 }}>Évolution depuis ta dernière analyse</h2>
              </div>
              <span className="badge badge-neutral">
                vs analyse du {prevDate} ({comparison.previousGameCount} partie
                {comparison.previousGameCount > 1 ? 's' : ''})
                {comparison.newGamesCount === 0 ? ' · mêmes parties' : ''}
              </span>
            </div>

            {report?.progressSinceLast?.headline && (
              <p style={{ margin: 0, fontSize: '0.94rem', color: 'var(--ink-primary)' }}>
                {report.progressSinceLast.headline}
              </p>
            )}

            <div className="grid-2">
              <div
                style={{
                  padding: 14,
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-elevated)',
                  borderLeft: '3px solid #81B64C',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontWeight: 700,
                    color: '#a6db6c',
                    marginBottom: 8,
                  }}
                >
                  <CheckCircle2 size={16} />
                  <span>Ce qui s’est amélioré</span>
                </div>
                {improvedList.length > 0 ? (
                  <ul
                    style={{
                      margin: 0,
                      paddingLeft: 18,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      fontSize: '0.88rem',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    {improvedList.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--ink-secondary)' }}>
                    Niveau globalement stable par rapport à la dernière analyse.
                  </p>
                )}
              </div>

              <div
                style={{
                  padding: 14,
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-elevated)',
                  borderLeft: '3px solid #FFA459',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontWeight: 700,
                    color: '#ffd3ad',
                    marginBottom: 8,
                  }}
                >
                  <Target size={16} />
                  <span>Encore à corriger</span>
                </div>
                {stillList.length > 0 ? (
                  <ul
                    style={{
                      margin: 0,
                      paddingLeft: 18,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      fontSize: '0.88rem',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    {stillList.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--ink-secondary)' }}>
                    Aucun point de régression majeur détecté sur ces parties.
                  </p>
                )}
              </div>
            </div>

            {report?.progressSinceLast?.newWatchouts &&
              report.progressSinceLast.newWatchouts.length > 0 && (
                <div
                  style={{
                    padding: '9px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'rgba(255, 164, 89, 0.12)',
                    color: '#ffd3ad',
                    fontSize: '0.86rem',
                  }}
                >
                  <strong>Nouveau point à surveiller : </strong>
                  {report.progressSinceLast.newWatchouts.join(' · ')}
                </div>
              )}
          </section>
        );
      })()}

      {/* Discussion directe avec le Coach sur tes parties et ton style */}
      {mainCoachChatCard}

      {/* Problèmes principaux à corriger */}
      {report && report.recurringWeaknesses.length > 0 ? (
        <section className="chess-card">
          <div className="section-header">
            <div>
              <div className="section-kicker">À travailler en priorité</div>
              <h2>Tes problèmes principaux</h2>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {report.recurringWeaknesses.slice(0, 3).map((w, idx) => (
              <div
                key={idx}
                className="chess-card elevated compact"
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: '1.02rem' }}>{w.title}</strong>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {w.frequency && <span className="badge badge-neutral">{w.frequency}</span>}
                    <span
                      className={`badge ${
                        w.severity === 'high'
                          ? 'badge-blunder'
                          : w.severity === 'medium'
                            ? 'badge-mistake'
                            : 'badge-inaccuracy'
                      }`}
                    >
                      {w.severity === 'high' ? 'Prioritaire' : w.severity === 'medium' ? 'Important' : 'À surveiller'}
                    </span>
                  </div>
                </div>

                <p style={{ color: 'var(--ink-secondary)', fontSize: '0.92rem' }}>{w.explanation}</p>

                <div
                  style={{
                    padding: '10px 13px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--chess-green-soft)',
                    color: '#d6f0b8',
                    fontSize: '0.89rem',
                  }}
                >
                  <strong>Le bon réflexe : </strong>
                  {w.actionableTip}
                </div>

                {w.exampleRefs && w.exampleRefs.length > 0 && (
                  <div className="chip-row">
                    {w.exampleRefs.map((ref, rIdx) => (
                      <button
                        key={rIdx}
                        type="button"
                        className="btn btn-sm"
                        style={{ background: 'var(--bg-surface)' }}
                        onClick={() => onJumpToMove(ref.gameId, ref.ply)}
                      >
                        <span>Voir sur l’échiquier : {ref.label}</span>
                        <ArrowRight size={13} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : (
        stats.criticalMoments.length > 0 && (
          <section className="chess-card">
            <div className="section-header">
              <div>
                <div className="section-kicker">Exemples concrets de tes parties</div>
                <h2>Les plus grosses erreurs repérées</h2>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {stats.criticalMoments.slice(0, 4).map((m) => (
                <div
                  key={`${m.gameId}-${m.ply}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    flexWrap: 'wrap',
                    padding: '12px 14px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-elevated)',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        className={`badge ${
                          m.classification === 'blunder' ? 'badge-blunder' : 'badge-mistake'
                        }`}
                      >
                        {m.isMissedWin
                          ? 'Gain manqué'
                          : m.classification === 'blunder'
                            ? 'Gaffe'
                            : 'Erreur'}
                      </span>
                      <strong>
                        Contre {m.opponentUsername} · Coup {m.moveNumber} (
                        <span className="mono">{formatSan(m.playedSan, notationStyle)}</span>)
                      </strong>
                    </div>
                    <div style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
                      Meilleur coup conseillé :{' '}
                      <strong className="mono" style={{ color: 'var(--chess-green)' }}>
                        {formatSan(m.bestSan, notationStyle)}
                      </strong>{' '}
                      ({formatPhaseLabel(m.phase).toLowerCase()})
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onJumpToMove(m.gameId, m.ply)}
                  >
                    Voir sur l’échiquier <ArrowRight size={14} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )
      )}

      {/* Plan simple + Points forts */}
      {report && (
        <section className="grid-2">
          {report.trainingPlan.length > 0 && (
            <div className="chess-card">
              <div className="section-kicker" style={{ marginBottom: 4 }}>
                Tes prochains réflexes
              </div>
              <h2 style={{ marginBottom: 14 }}>Plan simple pour progresser</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {report.trainingPlan.slice(0, 3).map((step) => (
                  <div
                    key={step.priority}
                    style={{
                      padding: '11px 13px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-elevated)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong>
                        {step.priority}. {step.title}
                      </strong>
                      <span className="badge badge-neutral">{step.frequency}</span>
                    </div>
                    <p style={{ fontSize: '0.86rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
                      {step.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {report.strengths.length > 0 && (
            <div className="chess-card">
              <div className="section-kicker" style={{ marginBottom: 4 }}>
                Continue comme ça
              </div>
              <h2 style={{ marginBottom: 14 }}>Ce que tu fais déjà bien</h2>
              <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 9, color: 'var(--ink-secondary)' }}>
                {report.strengths.slice(0, 3).map((s, idx) => (
                  <li key={idx} style={{ color: 'var(--ink-primary)' }}>
                    {s}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Accordéon optionnel pour stats détaillées */}
      <div>
        <button
          type="button"
          className="collapse-toggle"
          onClick={() => setShowDetailedStats((v) => !v)}
        >
          <span>Voir les stats détaillées (phases de jeu, gestion du temps, ouvertures)</span>
          {showDetailedStats ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
        </button>

        {showDetailedStats && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginTop: 14 }}>
            <section className="grid-2">
              <div className="chess-card">
                <h3 style={{ marginBottom: 12 }}>Précision selon le moment de la partie</h3>
                <div style={{ width: '100%', height: 210 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={phaseChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                      <XAxis dataKey="phase" stroke="#B8B5B0" fontSize={12} />
                      <YAxis domain={[0, 100]} stroke="#B8B5B0" fontSize={12} />
                      <Tooltip
                        contentStyle={{
                          background: '#262421',
                          border: 'none',
                          borderRadius: 8,
                          color: '#F4F3F1',
                        }}
                        formatter={(v: unknown) => [`${String(v ?? '')}%`, 'Précision']}
                      />
                      <Bar dataKey="precision" fill="#81B64C" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chess-card">
                <h3 style={{ marginBottom: 12 }}>Gestion du temps</h3>
                <div className="grid-2" style={{ marginBottom: 12 }}>
                  <div className="kpi-box">
                    <div className="kpi-label">Gaffes jouées trop vite</div>
                    <div className="kpi-value" style={{ fontSize: '1.3rem' }}>
                      {stats.timeStats.impulsiveBlunders}
                    </div>
                  </div>
                  <div className="kpi-box">
                    <div className="kpi-label">Erreurs manque de temps</div>
                    <div className="kpi-value" style={{ fontSize: '1.3rem' }}>
                      {stats.timeStats.zeitnotErrors}
                    </div>
                  </div>
                </div>
                {report?.timeManagementFeedback && (
                  <p style={{ fontSize: '0.89rem', color: 'var(--ink-secondary)' }}>
                    {report.timeManagementFeedback}
                  </p>
                )}
              </div>
            </section>

            {stats.openings.length > 0 && (
              <div className="chess-card">
                <h3 style={{ marginBottom: 10 }}>Tes ouvertures jouées</h3>
                <div style={{ overflowX: 'auto' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Ouverture</th>
                        <th>Parties</th>
                        <th>V / N / D</th>
                        <th>Précision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.openings.slice(0, 6).map((op) => (
                        <tr key={op.openingName}>
                          <td>
                            <strong>{op.openingName}</strong>
                          </td>
                          <td className="mono">{op.games}</td>
                          <td className="mono">
                            {op.wins} / {op.draws} / {op.losses}
                          </td>
                          <td className="mono">{op.avgAccuracy}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
