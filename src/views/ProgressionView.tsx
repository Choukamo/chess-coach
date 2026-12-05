import { useEffect, useState } from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ProgressionData } from '../../shared/types';
import { api } from '../utils/api';

interface ProgressionViewProps {
  onOpenSession: (sessionId: string) => void;
  onSessionsChanged: () => void;
}

export function ProgressionView({
  onOpenSession,
  onSessionsChanged,
}: ProgressionViewProps) {
  const [data, setData] = useState<ProgressionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getProgression();
      setData(res);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erreur lors du chargement de la progression.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleDelete = async (sessionId: string) => {
    await api.deleteSession(sessionId);
    onSessionsChanged();
    await load();
  };

  if (loading) {
    return (
      <div className="chess-card empty-state">
        <p>Chargement de ta progression…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="banner error">
        <span>{loadError}</span>
        <button type="button" className="btn btn-sm" onClick={() => void load()}>
          Réessayer
        </button>
      </div>
    );
  }

  if (!data || data.sessions.length === 0) {
    return (
      <div className="chess-card empty-state">
        <h2>Pas encore d’historique</h2>
        <p>
          Tes analyses seront enregistrées ici automatiquement pour suivre ta progression au fil des semaines.
        </p>
      </div>
    );
  }

  const latest = data.sessions[data.sessions.length - 1];
  const first = data.sessions[0];
  const accDelta = Math.round((latest.avgAccuracy - first.avgAccuracy) * 10) / 10;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Ma progression</h1>
          <p className="page-subtitle">
            Suis l’évolution de ta précision et la baisse de tes gaffes au fil de tes sessions.
          </p>
        </div>
      </header>

      <section className="grid-3">
        <div className="kpi-box">
          <div className="kpi-label">Sessions analysées</div>
          <div className="kpi-value">{data.sessions.length}</div>
          <div className="kpi-sub">Dernier Elo moyen : {latest.avgElo}</div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Précision récente</div>
          <div className="kpi-value">{latest.avgAccuracy}%</div>
          <div className="kpi-sub">
            {data.sessions.length > 1
              ? `${accDelta >= 0 ? '+' : ''}${accDelta}% depuis la 1re session`
              : 'Première session enregistrée'}
          </div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Exercices réussis</div>
          <div className="kpi-value" style={{ color: 'var(--chess-green)' }}>
            {data.puzzleStats.solvedCount}/{data.puzzleStats.total}
          </div>
          <div className="kpi-sub">Taux de réussite : {data.puzzleStats.successRate}%</div>
        </div>
      </section>

      <section className="grid-2">
        <div className="chess-card">
          <div className="section-kicker" style={{ marginBottom: 4 }}>
            Tendance récente
          </div>
          <h2 style={{ marginBottom: 12 }}>Précision par partie (%)</h2>
          <div style={{ width: '100%', height: 230 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.recentGamesTrend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                <XAxis dataKey="dateLabel" stroke="#B8B5B0" fontSize={12} />
                <YAxis domain={[30, 100]} stroke="#B8B5B0" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    background: '#262421',
                    border: 'none',
                    borderRadius: 8,
                    color: '#F4F3F1',
                  }}
                  formatter={(v: unknown) => [`${String(v ?? '')}%`, 'Précision']}
                  labelFormatter={(_, payload) => {
                    const p = payload?.[0]?.payload as ProgressionData['recentGamesTrend'][number] | undefined;
                    return p ? `vs ${p.opponent} (${p.dateLabel})` : '';
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="accuracy"
                  stroke="#81B64C"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="chess-card">
          <div className="section-kicker" style={{ marginBottom: 4 }}>
            Évolution par session
          </div>
          <h2 style={{ marginBottom: 12 }}>Gaffes &amp; Erreurs par partie</h2>
          <div style={{ width: '100%', height: 230 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.sessions} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                <XAxis dataKey="dateLabel" stroke="#B8B5B0" fontSize={12} />
                <YAxis stroke="#B8B5B0" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    background: '#262421',
                    border: 'none',
                    borderRadius: 8,
                    color: '#F4F3F1',
                  }}
                />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="blundersPerGame"
                  name="Gaffes / partie"
                  stroke="#FA412D"
                  strokeWidth={2.5}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="mistakesPerGame"
                  name="Erreurs / partie"
                  stroke="#FFA459"
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      <section className="chess-card">
        <div className="section-kicker" style={{ marginBottom: 4 }}>
          Archives locales
        </div>
        <h2 style={{ marginBottom: 12 }}>Toutes tes analyses passées</h2>

        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Joueur</th>
                <th>Parties</th>
                <th>Elo moyen</th>
                <th>V / N / D</th>
                <th>Précision</th>
                <th>Gaffes / partie</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {[...data.sessions].reverse().map((s) => (
                <tr key={s.id}>
                  <td className="mono">{s.dateLabel}</td>
                  <td>
                    <strong>{s.username}</strong>
                  </td>
                  <td className="mono">{s.gameCount}</td>
                  <td className="mono">{s.avgElo}</td>
                  <td className="mono">
                    {s.wins} / {s.draws} / {s.losses}
                  </td>
                  <td className="mono">{s.avgAccuracy}%</td>
                  <td className="mono">{s.blundersPerGame}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onOpenSession(s.id)}
                      >
                        Bilan <ArrowRight size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void handleDelete(s.id)}
                        aria-label="Supprimer cette session"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
