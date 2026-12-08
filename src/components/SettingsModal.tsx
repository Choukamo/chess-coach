import { useState } from 'react';
import { ExternalLink, KeyRound, Save, X } from 'lucide-react';
import type { AppSettings, CoachingStyle, GeminiModelId, NotationStyle } from '../../shared/types';
import { api } from '../utils/api';

interface SettingsModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSaved: (updated: AppSettings) => void;
}

export function SettingsModal({ settings, onClose, onSaved }: SettingsModalProps) {
  const [defaultUsername, setDefaultUsername] = useState(settings.defaultUsername);
  const [geminiModel, setGeminiModel] = useState(settings.geminiModel);
  const [coachingStyle, setCoachingStyle] = useState<CoachingStyle>(settings.coachingStyle);
  const [notationStyle, setNotationStyle] = useState<NotationStyle>(settings.notationStyle);
  const [defaultDepth, setDefaultDepth] = useState(settings.defaultDepth);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateSettings({
        defaultUsername,
        geminiModel,
        coachingStyle,
        notationStyle,
        defaultDepth,
        geminiApiKey: apiKeyInput.trim() || undefined,
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    try {
      const updated = await api.updateSettings({ clearGeminiKey: true });
      onSaved(updated);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div className="modal-panel">
        <div className="section-header" style={{ marginBottom: 18 }}>
          <div>
            <h2 id="settings-title">Réglages du Coach</h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', marginTop: 2 }}>
              Clé Gemini gratuite, style d’explication et notation
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Fermer">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="field-group">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label className="field-label" htmlFor="setting-gemini-key">
                Clé API Gemini (Google AI Studio)
              </label>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                style={{ fontSize: '0.79rem', display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}
              >
                Obtenir une clé gratuite <ExternalLink size={12} />
              </a>
            </div>
            <input
              id="setting-gemini-key"
              type="password"
              className="input"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                settings.hasGeminiKey
                  ? `Clé enregistrée (${settings.geminiKeyMasked}) — laisser vide pour garder`
                  : 'Coller votre clé AIza...'
              }
            />
            <p style={{ fontSize: '0.77rem', color: 'var(--ink-muted)', marginTop: 2 }}>
              Ta clé API reste enregistrée uniquement sur cet appareil (dans ton navigateur). Elle n’est jamais déployée ni partagée avec d’autres utilisateurs.
            </p>
            {settings.hasGeminiKey && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: '0.78rem',
                  color: 'var(--ink-secondary)',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <KeyRound size={13} />
                  Active (
                  {settings.geminiKeySource === 'browser'
                    ? 'enregistrée uniquement sur cet appareil'
                    : settings.geminiKeySource === 'settings'
                      ? 'Réglages'
                      : 'Fichier .env'}
                  )
                </span>
                {(settings.geminiKeySource === 'browser' ||
                  settings.geminiKeySource === 'settings') && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={handleClearKey}
                    disabled={saving}
                  >
                    Retirer la clé
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="setting-username">
              Pseudo Chess.com par défaut
            </label>
            <input
              id="setting-username"
              type="text"
              className="input"
              value={defaultUsername}
              onChange={(e) => setDefaultUsername(e.target.value)}
              placeholder="ex. MonPseudoChess"
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="setting-style">
              Manière dont le Coach t’explique
            </label>
            <select
              id="setting-style"
              className="select"
              value={coachingStyle}
              onChange={(e) => setCoachingStyle(e.target.value as CoachingStyle)}
            >
              <option value="pedagogue">Débutant &amp; pédagogue (recommandé)</option>
              <option value="direct">Direct et exigeant</option>
              <option value="concis">Ultra-concis (points courts)</option>
            </select>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label className="field-label" htmlFor="setting-notation">
                Notation des coups
              </label>
              <select
                id="setting-notation"
                className="select"
                value={notationStyle}
                onChange={(e) => setNotationStyle(e.target.value as NotationStyle)}
              >
                <option value="plain_french">Français simple (Dame en d2, Fou en b5)</option>
                <option value="international">Chess.com (Nf3, Qd2)</option>
                <option value="french">Française (Cf3, Dd2)</option>
              </select>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="setting-model">
                Modèle Gemini
              </label>
                <select
                  id="setting-model"
                  className="select"
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value as GeminiModelId)}
                >
                  <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite</option>
                  <option value="gemini-3.6-flash">Gemini 3.6 Flash</option>
                  <option value="gemini-3.8-flash">Gemini 3.8 Flash</option>
                  <option value="gemini-4-hydrogen">Gemini 4 Hydrogen</option>
                </select>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="setting-depth">
              Vitesse d’analyse Stockfish
            </label>
            <select
              id="setting-depth"
              className="select"
              value={defaultDepth}
              onChange={(e) => setDefaultDepth(Number(e.target.value))}
            >
              <option value={10}>Rapide · recommandée (prof. 10)</option>
              <option value={12}>Équilibrée (prof. 12)</option>
              <option value={14}>Approfondie (prof. 14)</option>
            </select>
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
            Moteur local : {settings.stockfishEngine.label}
          </div>

          {error && <div className="banner error">{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
            <button type="button" className="btn" onClick={onClose}>
              Annuler
            </button>
            <button type="submit" className="btn btn-chess" disabled={saving}>
              <Save size={15} />
              <span>{saving ? 'Enregistrement…' : 'Enregistrer'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
