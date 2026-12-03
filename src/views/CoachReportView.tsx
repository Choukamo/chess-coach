import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  Sparkles,
  Target,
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
  AppSettings,
  SessionDetail,
  SessionSummary,
} from '../../shared/types';
import { CoachChat } from '../components/CoachChat';

interface CoachReportViewProps {
  sessions: SessionSummary[];
  activeSession: SessionDetail | null;
  settings: AppSettings | null;
  onSelectSession: (sessionId: string) => void;
  onSessionUpdated: (updated: SessionDetail) => void;
  onJumpToMove: (gameId: string, ply: number) => void;
  onOpenSettings: () => void;
  onRegenerateReport: (sessionId: string) => Promise<void>;
}

export function CoachReportView({
  sessions,
  activeSession,
  settings,
  onSelectSession,
  onJumpToMove,
  onOpenSettings,
  onRegenerateReport,
}: CoachReportViewProps) {
  const [regenerating, setRegenerating] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);

  if (!activeSession) {
    return (
      <div className="paper-card empty-state">
        <h2>Aucun bilan disponible</h2>
        <p>
          Lance d’abord une analyse de tes parties Chess.com dans l’onglet « Analyser » pour recevoir ton diagnostic de progression.
        </p>
      </div>
    );
  }

  const { stats, report } = activeSession;

  const phaseChartData = [
    {
      phase: 'Ouverture',
      precision: stats.phaseStats.opening.accuracy ?? 0,
      erreurs: stats.phaseStats.opening.mistakes + stats.phaseStats.opening.blunders,
    },
    {
      phase: 'Milieu',
      precision: stats.phaseStats.middlegame.accuracy ?? 0,
      erreurs: stats.phaseStats.middlegame.mistakes + stats.phaseStats.middlegame.blunders,
    },
    {
      phase: 'Finale',
      precision: stats.phaseStats.endgame.accuracy ?? 0,
      erreurs: stats.phaseStats.endgame.mistakes + stats.phaseStats.endgame.blunders,
    },
  ];

  const handleRegenerate = async () => {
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <header className="page-header" style={{ marginBottom: 4 }}>
        <div>
          <h1>Bilan Coach IA — {activeSession.username}</h1>
          <p className="page-subtitle">
            {activeSession.gameCount} parties analysées (profondeur Stockfish {activeSession.depth}, Elo moyen {activeSession.avgElo})
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          {sessions.length > 1 && (
            <select
              className="select"
              style={{ width: 'auto', minWidth: 220 }}
              value={activeSession.id}
              onChange={(e) => onSelectSession(e.target.value)}
              aria-label="Choisir une session"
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
            className="btn"
            onClick={handleRegenerate}
            disabled={regenerating || !settings?.hasGeminiKey}
          >
            <RefreshCw size={15} />
            <span>{regenerating ? 'Génération Gemini…' : 'Régénérer le bilan IA'}</span>
          </button>
        </div>
      </header>

      {(activeSession.errorMessage || regenError) && (
        <div className="banner warn">
          <div>
            <strong>Bilan IA partiel ou en attente</strong>
            <p style={{ marginTop: 3, fontSize: '0.86rem' }}>
              {regenError ?? activeSession.errorMessage}
            </p>
          </div>
          {!settings?.hasGeminiKey && (
            <button type="button" className="btn btn-sm btn-primary" onClick={onOpenSettings}>
              Configurer clé Gemini
            </button>
          )}
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid-4">
        <div className="kpi-box">
          <div className="kpi-label">Précision moyenne</div>
          <div className="kpi-value">{stats.avgAccuracy}%</div>
          <div className="kpi-sub">
            Blancs {stats.colorStats.white.avgAccuracy ?? '—'}% · Noirs{' '}
            {stats.colorStats.black.avgAccuracy ?? '—'}%
          </div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Bilan Résultats</div>
          <div className="kpi-value">
            {stats.wins}V / {stats.draws}N / {stats.losses}D
          </div>
          <div className="kpi-sub">{stats.winRate}% de victoires</div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Gaffes / partie</div>
          <div className="kpi-value" style={{ color: 'var(--color-blunder)' }}>
            {stats.avgBlundersPerGame}
          </div>
          <div className="kpi-sub">
            +{stats.avgMistakesPerGame} erreurs · {stats.totalMissedWins} gains manqués
          </div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Gestion du temps</div>
          <div className="kpi-value">
            {stats.timeStats.avgTimePerMove !== null ? `${stats.timeStats.avgTimePerMove}s` : '—'}
          </div>
          <div className="kpi-sub">
            {stats.timeStats.impulsiveBlunders} gaffes rapides · {stats.timeStats.zeitnotErrors} en zeitnot
          </div>
        </div>
      </section>

      {/* AI Synthesis + Strengths */}
      {report && (
        <section className="grid-2">
          <div className="paper-card">
            <div className="section-header">
              <div>
                <div className="section-kicker">Diagnostic Gemini ({report.modelUsed})</div>
                <h2>Synthèse du Coach</h2>
              </div>
              <Sparkles size={18} color="var(--accent-felt)" />
            </div>
            <p style={{ lineHeight: 1.65 }}>{report.summary}</p>
          </div>

          <div className="paper-card">
            <div className="section-header">
              <div>
                <div className="section-kicker">Bases solides</div>
                <h2>Points forts repérés</h2>
              </div>
              <CheckCircle2 size={18} color="var(--color-good)" />
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {report.strengths.map((s, idx) => (
                <li key={idx}>{s}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Recurring Weaknesses */}
      {report && report.recurringWeaknesses.length > 0 && (
        <section className="paper-card">
          <div className="section-header">
            <div>
              <div className="section-kicker">Axes prioritaires</div>
              <h2>Erreurs récurrentes dans ta façon de jouer</h2>
            </div>
            <AlertTriangle size={18} color="var(--color-mistake)" />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {report.recurringWeaknesses.map((w, idx) => (
              <div
                key={idx}
                style={{
                  padding: '14px 16px',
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
                    marginBottom: 8,
                  }}
                >
                  <strong style={{ fontSize: '1rem' }}>{w.title}</strong>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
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
                      {w.severity === 'high'
                        ? 'Priorité haute'
                        : w.severity === 'medium'
                          ? 'Priorité moyenne'
                          : 'À surveiller'}
                    </span>
                  </div>
                </div>

                <p style={{ fontSize: '0.91rem', color: 'var(--ink-primary)', marginBottom: 8 }}>
                  {w.explanation}
                </p>

                <p
                  style={{
                    fontSize: '0.88rem',
                    color: 'var(--accent-felt)',
                    fontWeight: 600,
                    marginBottom: w.exampleRefs.length > 0 ? 10 : 0,
                  }}
                >
                  Réflexe à adopter : {w.actionableTip}
                </p>

                {w.exampleRefs && w.exampleRefs.length > 0 && (
                  <div className="chip-row">
                    {w.exampleRefs.map((ref, rIdx) => (
                      <button
                        key={rIdx}
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onJumpToMove(ref.gameId, ref.ply)}
                      >
                        <span>{ref.label}</span>
                        <ArrowRight size={13} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Phase Chart + Time Management */}
      <section className="grid-2">
        <div className="paper-card">
          <div className="section-header">
            <div>
              <div className="section-kicker">Répartition Stockfish</div>
              <h2>Précision par phase de jeu</h2>
            </div>
          </div>

          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={phaseChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4DDD0" />
                <XAxis dataKey="phase" stroke="#5C564E" fontSize={12} />
                <YAxis domain={[0, 100]} stroke="#5C564E" fontSize={12} />
                <Tooltip
                  formatter={(value, name) => [
                    name === 'precision' ? `${String(value ?? '')}%` : String(value ?? ''),
                    name === 'precision' ? 'Précision' : 'Erreurs/Gaffes',
                  ]}
                />
                <Bar dataKey="precision" fill="#255F3E" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {report && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                marginTop: 14,
                fontSize: '0.88rem',
                color: 'var(--ink-secondary)',
              }}
            >
              <div>
                <strong style={{ color: 'var(--ink-primary)' }}>Ouverture : </strong>
                {report.phaseAnalysis.opening}
              </div>
              <div>
                <strong style={{ color: 'var(--ink-primary)' }}>Milieu : </strong>
                {report.phaseAnalysis.middlegame}
              </div>
              <div>
                <strong style={{ color: 'var(--ink-primary)' }}>Finale : </strong>
                {report.phaseAnalysis.endgame}
              </div>
            </div>
          )}
        </div>

        <div className="paper-card">
          <div className="section-header">
            <div>
              <div className="section-kicker">Cadences 5 &amp; 10 min</div>
              <h2>Gestion du temps et impulsivité</h2>
            </div>
            <Clock size={18} color="var(--ink-secondary)" />
          </div>

          <div className="grid-2" style={{ marginBottom: 14 }}>
            <div className="kpi-box">
              <div className="kpi-label">Gaffes impulsives (&lt; 3s)</div>
              <div className="kpi-value" style={{ fontSize: '1.35rem' }}>
                {stats.timeStats.impulsiveBlunders}
              </div>
            </div>
            <div className="kpi-box">
              <div className="kpi-label">Erreurs en zeitnot</div>
              <div className="kpi-value" style={{ fontSize: '1.35rem' }}>
                {stats.timeStats.zeitnotErrors}
              </div>
            </div>
          </div>

          {report?.timeManagementFeedback && (
            <p style={{ fontSize: '0.91rem', lineHeight: 1.6, marginBottom: 14 }}>
              {report.timeManagementFeedback}
            </p>
          )}

          {report && report.trainingPlan.length > 0 && (
            <div style={{ borderTop: '1px solid var(--border-stone)', paddingTop: 14 }}>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10 }}>
                <Target size={16} color="var(--accent-felt)" />
                Plan d’entraînement recommandé
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {report.trainingPlan.map((step) => (
                  <div
                    key={step.priority}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-parchment)',
                      border: '1px solid var(--border-stone)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong style={{ fontSize: '0.9rem' }}>
                        {step.priority}. {step.title}
                      </strong>
                      <span className="badge badge-neutral">{step.frequency}</span>
                    </div>
                    <p style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
                      {step.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Openings Table */}
      {stats.openings.length > 0 && (
        <section className="paper-card">
          <div className="section-header">
            <div>
              <div className="section-kicker">Répertoire observé</div>
              <h2>Ouvertures jouées dans cette session</h2>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ouverture</th>
                  <th>Parties</th>
                  <th>Résultats (V/N/D)</th>
                  <th>Précision</th>
                  <th>Gaffes / partie</th>
                  {report && <th>Conseil du Coach</th>}
                </tr>
              </thead>
              <tbody>
                {stats.openings.slice(0, 8).map((op) => {
                  const rec = report?.openingRecommendations.find((r) =>
                    op.openingName.toLowerCase().includes(r.openingName.toLowerCase()) ||
                    r.openingName.toLowerCase().includes(op.openingName.toLowerCase())
                  );
                  return (
                    <tr key={op.openingName}>
                      <td>
                        <strong>{op.openingName}</strong>
                      </td>
                      <td className="mono">{op.games}</td>
                      <td className="mono">
                        {op.wins} / {op.draws} / {op.losses}
                      </td>
                      <td className="mono">{op.avgAccuracy}%</td>
                      <td className="mono">{op.blundersPerGame}</td>
                      {report && (
                        <td style={{ fontSize: '0.83rem', color: 'var(--ink-secondary)' }}>
                          {rec ? `${rec.verdict} — ${rec.suggestion}` : '—'}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Session Chat */}
      <section className="paper-card">
        <div className="section-header">
          <div>
            <div className="section-kicker">Discussion globale</div>
            <h2>Poser une question au Coach sur cette session</h2>
          </div>
        </div>
        <CoachChat
          scopeType="session"
          scopeId={activeSession.id}
          contextLabel={`Session de ${activeSession.gameCount} parties (${activeSession.username})`}
          suggestions={[
            'Quel est mon tout premier défaut à corriger cette semaine ?',
            'Comment mieux gérer mon temps en 5 min et 10 min ?',
            'Quelle ouverture me conseilles-tu de simplifier ?',
          ]}
          hasGeminiKey={Boolean(settings?.hasGeminiKey)}
          onOpenSettings={onOpenSettings}
        />
      </section>
    </div>
  );
}
