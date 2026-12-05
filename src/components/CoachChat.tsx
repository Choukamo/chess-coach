import { useEffect, useRef, useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import type { ChatMessage, ChatScopeType } from '../../shared/types';
import { api } from '../utils/api';

interface CoachChatProps {
  scopeType: ChatScopeType;
  scopeId: string;
  ply?: number | null;
  contextLabel: string;
  suggestions: string[];
  placeholder?: string;
  costNote?: string;
  hasGeminiKey: boolean;
  onOpenSettings: () => void;
}

export function CoachChat({
  scopeType,
  scopeId,
  ply = null,
  contextLabel,
  suggestions,
  placeholder,
  costNote,
  hasGeminiKey,
  onOpenSettings,
}: CoachChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messagesBoxRef = useRef<HTMLDivElement | null>(null);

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
    if (messagesBoxRef.current) {
      messagesBoxRef.current.scrollTop = messagesBoxRef.current.scrollHeight;
    }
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
      <div className="banner warn">
        <div>
          <strong>Clé API Gemini requise pour poser une question</strong>
          <p style={{ marginTop: 3, fontSize: '0.84rem' }}>
            Ajoute ta clé gratuite Google AI Studio dans Réglages pour discuter avec le Coach.
          </p>
        </div>
        <button type="button" className="btn btn-sm btn-primary" onClick={onOpenSettings}>
          Ajouter ma clé
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
          Questions rapides sur {contextLabel.toLowerCase()}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {costNote && (
            <span style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{costNote}</span>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={handleClear}
              title="Effacer la conversation"
            >
              <Trash2 size={13} />
              <span>Effacer</span>
            </button>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 7 }}>
        {suggestions.map((s) => (
          <button
            key={s}
            type="button"
            className="question-chip"
            disabled={loading}
            onClick={() => void sendMessage(s)}
          >
            {s}
          </button>
        ))}
      </div>

      {(messages.length > 0 || loading) && (
        <div ref={messagesBoxRef} className="chat-messages">
          {messages.map((m) => (
            <div key={m.id} className={`chat-bubble ${m.role}`}>
              {m.content}
            </div>
          ))}
          {loading && (
            <div className="chat-bubble assistant" style={{ color: 'var(--ink-secondary)' }}>
              Le Coach réfléchit…
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="banner error" style={{ padding: '8px 12px', fontSize: '0.82rem' }}>
          <span>{error}</span>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        style={{ display: 'flex', gap: 8 }}
      >
        <input
          type="text"
          data-testid={`coach-chat-input-${scopeType}`}
          className="input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={placeholder ?? 'Ou pose ta propre question…'}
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
