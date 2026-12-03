import { useEffect, useRef, useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { api } from '../utils/api';

interface CoachChatProps {
  scopeType: 'game' | 'session';
  scopeId: string;
  ply?: number | null;
  contextLabel: string;
  suggestions: string[];
  hasGeminiKey: boolean;
  onOpenSettings: () => void;
}

export function CoachChat({
  scopeType,
  scopeId,
  ply = null,
  contextLabel,
  suggestions,
  hasGeminiKey,
  onOpenSettings,
}: CoachChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    setError(null);
    api
      .listChat(scopeType, scopeId)
      .then((rows) => {
        if (active) setMessages(rows);
      })
      .catch(() => {
        if (active) setMessages([]);
      });
    return () => {
      active = false;
    };
  }, [scopeType, scopeId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, loading]);

  const sendMessage = async (textToSend?: string) => {
    const content = (textToSend ?? input).trim();
    if (!content || loading) return;
    if (!textToSend) setInput('');
    setError(null);
    setLoading(true);

    try {
      const res = await api.sendChatMessage({
        scopeType,
        scopeId,
        ply,
        message: content,
      });
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la réponse du coach.');
    } finally {
      setLoading(false);
    }
  };

  const handleClear = async () => {
    await api.clearChat(scopeType, scopeId);
    setMessages([]);
  };

  if (!hasGeminiKey) {
    return (
      <div className="banner warn" style={{ marginTop: 8 }}>
        <div>
          <strong>Clé API Gemini requise pour le chat</strong>
          <p style={{ marginTop: 4, fontSize: '0.84rem' }}>
            Ajoutez votre clé gratuite Google AI Studio dans les Réglages pour discuter avec le coach IA de cette position.
          </p>
        </div>
        <button type="button" className="btn btn-sm btn-primary" onClick={onOpenSettings}>
          Configurer
        </button>
      </div>
    );
  }

  return (
    <div className="chat-box">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingBottom: 8,
          borderBottom: '1px solid var(--border-stone)',
        }}
      >
        <span style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)' }}>
          Contexte envoyé : <strong>{contextLabel}</strong>
        </span>
        {messages.length > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleClear}
            title="Effacer la conversation"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      <div className="chat-messages">
        {messages.length === 0 && (
          <div style={{ padding: '12px 4px', color: 'var(--ink-secondary)', fontSize: '0.86rem' }}>
            <p style={{ marginBottom: 10 }}>
              Pose une question au coach sur {contextLabel.toLowerCase()} :
            </p>
            <div className="chip-row">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip-btn"
                  style={{ fontSize: '0.79rem', textAlign: 'left' }}
                  onClick={() => void sendMessage(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`chat-bubble ${m.role}`}>
            {m.content}
          </div>
        ))}

        {loading && (
          <div className="chat-bubble assistant" style={{ color: 'var(--ink-muted)' }}>
            Le coach analyse la position et rédige sa réponse…
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {error && (
        <div className="banner error" style={{ padding: '8px 12px', marginBottom: 8, fontSize: '0.82rem' }}>
          <span>{error}</span>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        style={{ display: 'flex', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border-stone)' }}
      >
        <input
          type="text"
          className="input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Pose ta question au coach…"
          disabled={loading}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={loading || !input.trim()}
          aria-label="Envoyer"
        >
          <Send size={15} />
        </button>
      </form>
    </div>
  );
}
